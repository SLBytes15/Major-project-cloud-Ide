import type { Duplex } from "node:stream";
import WebSocket from "ws";
import type { WsServerMessage } from "@cloud-ide/shared";
import type { ExecutionConfig } from "./config.js";
import { resolveHostWorkspacePath } from "./path-safety.js";
import {
  buildTerminalContainerCreateOptions,
  resolveWorkspaceBindSource,
  type DockerClient,
  type SandboxContainer
} from "./sandbox-runner.js";
import { ContainerTelemetryMonitor } from "./telemetry-monitor.js";

export const DEFAULT_RING_BUFFER_BYTES = 50 * 1024;

export class CircularRingBuffer {
  private readonly chunks: Buffer[] = [];
  private totalBytes = 0;

  constructor(private readonly maxBytes = DEFAULT_RING_BUFFER_BYTES) {}

  push(data: Buffer | string): void {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    if (buf.length === 0) return;

    if (buf.length >= this.maxBytes) {
      this.chunks.length = 0;
      this.chunks.push(buf.subarray(buf.length - this.maxBytes));
      this.totalBytes = this.maxBytes;
      return;
    }

    this.chunks.push(buf);
    this.totalBytes += buf.length;

    while (this.totalBytes > this.maxBytes && this.chunks.length > 0) {
      const oldest = this.chunks[0]!;
      const excess = this.totalBytes - this.maxBytes;
      if (oldest.length <= excess) {
        this.chunks.shift();
        this.totalBytes -= oldest.length;
      } else {
        this.chunks[0] = oldest.subarray(excess);
        this.totalBytes -= excess;
      }
    }
  }

  sizeBytes(): number {
    return this.totalBytes;
  }

  toString(): string {
    if (this.chunks.length === 0) return "";
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

interface ActiveTerminalSession {
  key: string;
  sessionId: string;
  container: SandboxContainer;
  stream: Duplex;
  ringBuffer: CircularRingBuffer;
  activeWs: WebSocket | null;
  idleTimer: NodeJS.Timeout | null;
  graceTimer: NodeJS.Timeout | null;
  telemetryMonitor: ContainerTelemetryMonitor;
  closing: boolean;
}

function sendWs(ws: WebSocket | null, message: WsServerMessage): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

export class TerminalSessionManager {
  private readonly sessions = new Map<string, ActiveTerminalSession>();
  private readonly wsToKey = new Map<WebSocket, string>();

  constructor(
    private readonly docker: DockerClient,
    private readonly config: ExecutionConfig
  ) {}

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  async attach(params: {
    ws: WebSocket;
    workspaceId: string;
    sessionId?: string | undefined;
    cols: number;
    rows: number;
  }): Promise<{ reconnected: boolean; sessionId: string }> {
    const sessionId = params.sessionId ?? "default";
    const key = `${params.workspaceId}:${sessionId}`;

    // Detach this WebSocket from any previous session it held
    const prevKey = this.wsToKey.get(params.ws);
    if (prevKey && prevKey !== key) {
      this.detachClient(params.ws);
    }

    const existing = this.sessions.get(key);
    if (existing && !existing.closing) {
      if (existing.graceTimer) {
        clearTimeout(existing.graceTimer);
        existing.graceTimer = null;
      }
      if (existing.activeWs && existing.activeWs !== params.ws) {
        this.wsToKey.delete(existing.activeWs);
      }
      existing.activeWs = params.ws;
      this.wsToKey.set(params.ws, key);
      this.resetIdleTimer(existing);

      if (existing.container.resize) {
        await existing.container.resize({ h: params.rows, w: params.cols }).catch(() => undefined);
      }

      const buffered = existing.ringBuffer.toString();
      if (buffered.length > 0) {
        sendWs(params.ws, {
          type: "terminal:replay",
          sessionId,
          data: buffered
        });
      }
      return { reconnected: true, sessionId };
    }

    const localWorkspacePath = resolveHostWorkspacePath(
      this.config.workspacesRoot,
      params.workspaceId
    );
    const hostWorkspacePath = await resolveWorkspaceBindSource(
      this.docker,
      this.config.workspacesRoot,
      params.workspaceId,
      localWorkspacePath
    );
    const container = await this.docker.createContainer(
      buildTerminalContainerCreateOptions({
        config: this.config,
        sessionId,
        workspaceId: params.workspaceId,
        hostWorkspacePath
      })
    );
    const stream = (await container.attach({
      stream: true,
      stdin: true,
      stdout: true,
      stderr: true,
      hijack: true
    })) as Duplex;

    const session: ActiveTerminalSession = {
      key,
      sessionId,
      container,
      stream,
      ringBuffer: new CircularRingBuffer(this.config.terminalRingBufferBytes),
      activeWs: params.ws,
      idleTimer: null,
      graceTimer: null,
      telemetryMonitor: null as unknown as ContainerTelemetryMonitor,
      closing: false
    };

    session.telemetryMonitor = new ContainerTelemetryMonitor(
      container,
      params.workspaceId,
      this.config,
      (telemetry) => {
        sendWs(session.activeWs, telemetry);
      }
    );

    this.sessions.set(key, session);
    this.wsToKey.set(params.ws, key);

    stream.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      session.ringBuffer.push(buf);
      this.resetIdleTimer(session);
      sendWs(session.activeWs, { type: "terminal:output", data: buf.toString("utf8") });
    });

    stream.on("end", () => {
      void this.destroySession(key, "Shell process exited", 0);
    });

    stream.on("error", () => {
      void this.destroySession(key, "Terminal stream error", 1);
    });

    await container.start();
    session.telemetryMonitor.start();
    if (container.resize) {
      await container.resize({ h: params.rows, w: params.cols }).catch(() => undefined);
    }
    this.resetIdleTimer(session);

    void container
      .wait()
      .then((res) => {
        const code = typeof res.StatusCode === "number" ? res.StatusCode : 0;
        void this.destroySession(key, "Shell process exited", code);
      })
      .catch(() => undefined);

    return { reconnected: false, sessionId };
  }

  sendInput(ws: WebSocket, data: string): boolean {
    const key = this.wsToKey.get(ws);
    if (!key) return false;
    const session = this.sessions.get(key);
    if (!session || session.stream.destroyed) return false;
    this.resetIdleTimer(session);
    session.stream.write(data);
    return true;
  }

  async resize(ws: WebSocket, cols: number, rows: number): Promise<void> {
    const key = this.wsToKey.get(ws);
    if (!key) return;
    const session = this.sessions.get(key);
    if (!session?.container.resize) return;
    await session.container.resize({ h: rows, w: cols }).catch(() => undefined);
  }

  detachClient(ws: WebSocket): void {
    const key = this.wsToKey.get(ws);
    this.wsToKey.delete(ws);
    if (!key) return;

    const session = this.sessions.get(key);
    if (!session || session.activeWs !== ws || session.closing) return;
    session.activeWs = null;

    if (session.graceTimer) clearTimeout(session.graceTimer);
    session.graceTimer = setTimeout(() => {
      session.graceTimer = null;
      if (!session.activeWs) {
        void this.destroySession(key, "Terminal reconnect grace period expired", 0);
      }
    }, this.config.terminalReconnectGraceMs);
    session.graceTimer.unref();
  }

  async destroySession(key: string, reason?: string, exitCode = 0): Promise<void> {
    const session = this.sessions.get(key);
    if (!session || session.closing) return;
    session.closing = true;
    this.sessions.delete(key);

    if (session.idleTimer) {
      clearTimeout(session.idleTimer);
      session.idleTimer = null;
    }
    if (session.graceTimer) {
      clearTimeout(session.graceTimer);
      session.graceTimer = null;
    }
    session.telemetryMonitor.stop();
    if (session.activeWs) {
      this.wsToKey.delete(session.activeWs);
    }
    if (!session.stream.destroyed) {
      session.stream.destroy();
    }

    await session.container.kill({ signal: "SIGKILL" }).catch(() => undefined);
    await session.container.remove({ force: true }).catch(() => undefined);

    if (reason !== undefined) {
      sendWs(session.activeWs, {
        type: "terminal:exit",
        exitCode,
        reason
      });
    }
  }

  async closeAll(): Promise<void> {
    const keys = Array.from(this.sessions.keys());
    await Promise.all(keys.map((k) => this.destroySession(k)));
  }

  private resetIdleTimer(session: ActiveTerminalSession): void {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      void this.destroySession(session.key, "Terminal session timed out due to inactivity", 124);
    }, this.config.terminalIdleTimeoutMs);
    session.idleTimer.unref();
  }
}

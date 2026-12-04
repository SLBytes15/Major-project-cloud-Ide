import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { Duplex, Readable } from "node:stream";
import type Dockerode from "dockerode";
import type {
  ContainerTelemetryDto,
  ExecuteCodeRequest,
  ExecuteCodeResultDto,
  ExecutionLanguage
} from "@cloud-ide/shared";
import type { ExecutionConfig } from "./config.js";
import { resolveHostWorkspacePath, resolveSafeEntryFile } from "./path-safety.js";
import { ContainerTelemetryMonitor } from "./telemetry-monitor.js";

export const SANDBOX_LABEL_KEY = "app";
export const SANDBOX_LABEL_VALUE = "cloud-ide-sandbox";

export interface SandboxContainer {
  start(): Promise<unknown>;
  attach(options: {
    stream: boolean;
    stdin?: boolean;
    stdout: boolean;
    stderr: boolean;
    hijack?: boolean;
  }): Promise<Readable | Duplex>;
  wait(): Promise<{ StatusCode?: number }>;
  inspect(): Promise<{
    State?: { ExitCode?: number; OOMKilled?: boolean };
    Mounts?: Array<{ Source?: string; Destination?: string }>;
  }>;
  stats?(options?: { stream?: boolean }): Promise<unknown>;
  resize?(options: { h: number; w: number }): Promise<unknown>;
  kill(options?: { signal?: string }): Promise<unknown>;
  remove(options?: { force?: boolean }): Promise<unknown>;
}

export interface DockerClient {
  ping(): Promise<unknown>;
  createContainer(options: Dockerode.ContainerCreateOptions): Promise<SandboxContainer>;
  listContainers(options?: {
    all?: boolean;
    filters?: Record<string, string[]>;
  }): Promise<Array<{ Id: string }>>;
  getContainer(id: string): SandboxContainer;
}

const mountSourceCache = new Map<string, string | null>();

/**
 * When execution-service runs inside a Docker container with a named volume or bind mount
 * at `config.workspacesRoot`, sibling sandbox containers spawned via `/var/run/docker.sock`
 * must bind-mount the host/VM `Source` path rather than the container-internal path.
 */
export async function resolveWorkspaceBindSource(
  docker: DockerClient,
  workspacesRoot: string,
  workspaceId: string,
  localWorkspacePath: string
): Promise<string> {
  if (!mountSourceCache.has(workspacesRoot)) {
    let resolvedSource: string | null = null;
    try {
      const self = docker.getContainer(hostname());
      const info = await self.inspect();
      const match = info.Mounts?.find((m) => m.Destination === workspacesRoot);
      if (match?.Source) {
        resolvedSource = match.Source;
      }
    } catch {
      // Not running inside a Docker container (or host-mode execution): use local path directly.
    }
    mountSourceCache.set(workspacesRoot, resolvedSource);
  }

  const sourceRoot = mountSourceCache.get(workspacesRoot);
  return sourceRoot ? `${sourceRoot}/${workspaceId}` : localWorkspacePath;
}

export function buildLanguageCommand(language: ExecutionLanguage, entryFile: string): string[] {
  const containerFilePath = `/workspace/${entryFile}`;
  switch (language) {
    case "python":
      return ["python3", containerFilePath];
    case "node":
      return ["node", containerFilePath];
    case "bash":
      return ["bash", containerFilePath];
    case "cpp":
      return [
        "bash",
        "-lc",
        'g++ -std=c++17 -O2 -o /tmp/a.out "$1" && /tmp/a.out',
        "sh",
        containerFilePath
      ];
  }
}

export function buildContainerCreateOptions(params: {
  config: ExecutionConfig;
  executionId: string;
  workspaceId: string;
  hostWorkspacePath: string;
  language: ExecutionLanguage;
  safeEntryFile: string;
}): Dockerode.ContainerCreateOptions {
  const { config, executionId, workspaceId, hostWorkspacePath, language, safeEntryFile } = params;

  return {
    Image: config.sandboxImage,
    Cmd: buildLanguageCommand(language, safeEntryFile),
    User: "1000:1000",
    WorkingDir: "/workspace",
    Tty: false,
    AttachStdout: true,
    AttachStderr: true,
    NetworkDisabled: config.networkMode === "none",
    Env: ["HOME=/tmp", "PATH=/usr/local/bin:/usr/bin:/bin"],
    Labels: {
      [SANDBOX_LABEL_KEY]: SANDBOX_LABEL_VALUE,
      workspaceId,
      executionId
    },
    HostConfig: {
      Binds: [`${hostWorkspacePath}:/workspace:rw`],
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges", `seccomp=${config.seccompProfileJson}`],
      Memory: config.memoryBytes,
      MemorySwap: config.memoryBytes,
      NanoCpus: config.nanoCpus,
      PidsLimit: config.pidsLimit,
      NetworkMode: config.networkMode,
      Tmpfs: {
        "/tmp": "rw,exec,nosuid,nodev,size=64m"
      },
      AutoRemove: false
    }
  };
}

/**
 * Demuxes Docker's 8-byte multiplexed stream frames (stdout=1, stderr=2)
 * while enforcing a strict combined byte limit.
 */
export function collectDemuxedOutput(
  stream: Readable,
  maxOutputBytes: number
): Promise<{ stdout: string; stderr: string; truncated: boolean }> {
  return new Promise((resolvePromise) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;
    let truncated = false;
    let pending: Buffer = Buffer.alloc(0);
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      resolvePromise({
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        truncated
      });
    };

    const appendChunk = (streamType: number, payload: Buffer) => {
      if (payload.length === 0) return;
      const remaining = maxOutputBytes - totalBytes;
      if (remaining <= 0) {
        truncated = true;
        return;
      }
      const slice = payload.length > remaining ? payload.subarray(0, remaining) : payload;
      if (payload.length > remaining) {
        truncated = true;
      }
      totalBytes += slice.length;
      if (streamType === 2) {
        stderrChunks.push(slice);
      } else {
        stdoutChunks.push(slice);
      }
    };

    stream.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      pending = pending.length > 0 ? Buffer.concat([pending, buf]) : buf;

      while (pending.length >= 8) {
        const streamType = pending[0]!;
        const frameSize = pending.readUInt32BE(4);
        if (pending.length < 8 + frameSize) {
          break;
        }
        const payload = pending.subarray(8, 8 + frameSize);
        pending = pending.subarray(8 + frameSize);
        appendChunk(streamType, payload);
      }
    });

    stream.on("end", finish);
    stream.on("close", finish);
    stream.on("error", finish);
  });
}

export async function cleanupOrphanContainers(docker: DockerClient): Promise<number> {
  const containers = await docker.listContainers({
    all: true,
    filters: {
      label: [`${SANDBOX_LABEL_KEY}=${SANDBOX_LABEL_VALUE}`]
    }
  });

  let removed = 0;
  for (const info of containers) {
    try {
      await docker.getContainer(info.Id).remove({ force: true });
      removed += 1;
    } catch {
      // Container may have already exited/removed concurrently.
    }
  }
  return removed;
}

export async function runSandboxedExecution(
  docker: DockerClient,
  config: ExecutionConfig,
  request: ExecuteCodeRequest
): Promise<ExecuteCodeResultDto> {
  const executionId = randomUUID();
  const localWorkspacePath = resolveHostWorkspacePath(config.workspacesRoot, request.workspaceId);
  const safeEntryFile = resolveSafeEntryFile(localWorkspacePath, request.entryFile);
  const hostWorkspacePath = await resolveWorkspaceBindSource(
    docker,
    config.workspacesRoot,
    request.workspaceId,
    localWorkspacePath
  );

  const effectiveTimeoutMs = Math.min(
    request.timeoutMs ?? config.defaultTimeoutMs,
    config.maxTimeoutMs
  );

  const createOptions = buildContainerCreateOptions({
    config,
    executionId,
    workspaceId: request.workspaceId,
    hostWorkspacePath,
    language: request.language,
    safeEntryFile
  });

  const container = await docker.createContainer(createOptions);
  const startedAt = Date.now();
  let timedOut = false;
  let timeoutHandle: NodeJS.Timeout | undefined;
  let stream: Readable | undefined;

  try {
    stream = await container.attach({ stream: true, stdout: true, stderr: true });
    const outputPromise = collectDemuxedOutput(stream, config.maxOutputBytes);

    timeoutHandle = setTimeout(() => {
      timedOut = true;
      void container.kill({ signal: "SIGKILL" }).catch(() => undefined);
      void container.remove({ force: true }).catch(() => undefined);
    }, effectiveTimeoutMs);

    await container.start();
    const waitResult = await container.wait().catch(() => ({ StatusCode: 137 }));

    let exitCode = typeof waitResult.StatusCode === "number" ? waitResult.StatusCode : 1;
    let oomKilled = false;

    try {
      const inspected = await container.inspect();
      if (typeof inspected.State?.ExitCode === "number") {
        exitCode = inspected.State.ExitCode;
      }
      oomKilled = Boolean(inspected.State?.OOMKilled);
    } catch {
      // If container was already force-removed on timeout, keep waitResult fallback.
    }

    if (timedOut) {
      stream.destroy();
    }
    const output = await outputPromise;

    return {
      executionId,
      workspaceId: request.workspaceId,
      language: request.language,
      stdout: output.stdout,
      stderr: output.stderr,
      exitCode: timedOut ? 137 : exitCode,
      durationMs: Date.now() - startedAt,
      timedOut,
      oomKilled,
      truncated: output.truncated
    };
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (stream && !stream.destroyed) {
      stream.destroy();
    }
    await container.remove({ force: true }).catch(() => undefined);
  }
}

export function buildTerminalContainerCreateOptions(params: {
  config: ExecutionConfig;
  sessionId: string;
  workspaceId: string;
  hostWorkspacePath: string;
}): Dockerode.ContainerCreateOptions {
  const { config, sessionId, workspaceId, hostWorkspacePath } = params;

  return {
    Image: config.sandboxImage,
    Cmd: ["/bin/bash"],
    User: "1000:1000",
    WorkingDir: "/workspace",
    Tty: true,
    OpenStdin: true,
    AttachStdin: true,
    AttachStdout: true,
    AttachStderr: true,
    NetworkDisabled: config.networkMode === "none",
    Env: ["HOME=/tmp", "PATH=/usr/local/bin:/usr/bin:/bin", "TERM=xterm-256color"],
    Labels: {
      [SANDBOX_LABEL_KEY]: SANDBOX_LABEL_VALUE,
      workspaceId,
      terminalSessionId: sessionId
    },
    HostConfig: {
      Binds: [`${hostWorkspacePath}:/workspace:rw`],
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges", `seccomp=${config.seccompProfileJson}`],
      Memory: config.memoryBytes,
      MemorySwap: config.memoryBytes,
      NanoCpus: config.nanoCpus,
      PidsLimit: config.pidsLimit,
      NetworkMode: config.networkMode,
      Tmpfs: {
        "/tmp": "rw,exec,nosuid,nodev,size=64m"
      },
      AutoRemove: false
    }
  };
}

export interface StreamingExecutionCallbacks {
  onStdout: (chunk: string) => void;
  onStderr: (chunk: string) => void;
  onTelemetry?: (telemetry: ContainerTelemetryDto) => void;
}

export async function runStreamingExecution(
  docker: DockerClient,
  config: ExecutionConfig,
  request: ExecuteCodeRequest & { executionId?: string | undefined },
  callbacks: StreamingExecutionCallbacks
): Promise<Omit<ExecuteCodeResultDto, "stdout" | "stderr">> {
  const executionId = request.executionId ?? randomUUID();
  const localWorkspacePath = resolveHostWorkspacePath(config.workspacesRoot, request.workspaceId);
  const safeEntryFile = resolveSafeEntryFile(localWorkspacePath, request.entryFile);
  const hostWorkspacePath = await resolveWorkspaceBindSource(
    docker,
    config.workspacesRoot,
    request.workspaceId,
    localWorkspacePath
  );

  const effectiveTimeoutMs = Math.min(
    request.timeoutMs ?? config.defaultTimeoutMs,
    config.maxTimeoutMs
  );

  const createOptions = buildContainerCreateOptions({
    config,
    executionId,
    workspaceId: request.workspaceId,
    hostWorkspacePath,
    language: request.language,
    safeEntryFile
  });

  const container = await docker.createContainer(createOptions);
  const startedAt = Date.now();
  let timedOut = false;
  let timeoutHandle: NodeJS.Timeout | undefined;
  let stream: Readable | undefined;
  const telemetryMonitor = callbacks.onTelemetry
    ? new ContainerTelemetryMonitor(container, request.workspaceId, config, callbacks.onTelemetry)
    : null;

  try {
    stream = await container.attach({ stream: true, stdout: true, stderr: true });

    let totalBytes = 0;
    let truncated = false;
    let pending: Buffer = Buffer.alloc(0);

    const streamFinished = new Promise<void>((resolveStream) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolveStream();
      };

      const emitChunk = (streamType: number, payload: Buffer) => {
        if (payload.length === 0) return;
        const remaining = config.maxOutputBytes - totalBytes;
        if (remaining <= 0) {
          truncated = true;
          return;
        }
        const slice = payload.length > remaining ? payload.subarray(0, remaining) : payload;
        if (payload.length > remaining) {
          truncated = true;
        }
        totalBytes += slice.length;
        const text = slice.toString("utf8");
        if (streamType === 2) {
          callbacks.onStderr(text);
        } else {
          callbacks.onStdout(text);
        }
      };

      stream!.on("data", (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        pending = pending.length > 0 ? Buffer.concat([pending, buf]) : buf;

        while (pending.length >= 8) {
          const streamType = pending[0]!;
          const frameSize = pending.readUInt32BE(4);
          if (pending.length < 8 + frameSize) {
            break;
          }
          const payload = pending.subarray(8, 8 + frameSize);
          pending = pending.subarray(8 + frameSize);
          emitChunk(streamType, payload);
        }
      });

      stream!.on("end", done);
      stream!.on("close", done);
      stream!.on("error", done);
    });

    timeoutHandle = setTimeout(() => {
      timedOut = true;
      void container.kill({ signal: "SIGKILL" }).catch(() => undefined);
      void container.remove({ force: true }).catch(() => undefined);
    }, effectiveTimeoutMs);

    await container.start();
    telemetryMonitor?.start();
    const waitResult = await container.wait().catch(() => ({ StatusCode: 137 }));

    let exitCode = typeof waitResult.StatusCode === "number" ? waitResult.StatusCode : 1;
    let oomKilled = false;

    try {
      const inspected = await container.inspect();
      if (typeof inspected.State?.ExitCode === "number") {
        exitCode = inspected.State.ExitCode;
      }
      oomKilled = Boolean(inspected.State?.OOMKilled);
    } catch {
      // Container may have already been removed on timeout.
    }

    if (timedOut) {
      stream.destroy();
    }
    await streamFinished;

    return {
      executionId,
      workspaceId: request.workspaceId,
      language: request.language,
      exitCode: timedOut ? 137 : exitCode,
      durationMs: Date.now() - startedAt,
      timedOut,
      oomKilled,
      truncated
    };
  } finally {
    telemetryMonitor?.stop();
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    if (stream && !stream.destroyed) {
      stream.destroy();
    }
    await container.remove({ force: true }).catch(() => undefined);
  }
}

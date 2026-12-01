import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import WebSocket from "ws";
import { loadConfig } from "../src/config.js";
import type { DockerClient, SandboxContainer } from "../src/sandbox-runner.js";
import { CircularRingBuffer } from "../src/terminal-session-manager.js";
import { attachExecutionWebSocketServer } from "../src/ws-server.js";

test("CircularRingBuffer caps at 50 KB and drops oldest bytes cleanly", () => {
  const ring = new CircularRingBuffer(50 * 1024);
  const chunkA = "A".repeat(30 * 1024);
  const chunkB = "B".repeat(30 * 1024);

  ring.push(chunkA);
  assert.equal(ring.sizeBytes(), 30 * 1024);

  ring.push(chunkB);
  assert.equal(ring.sizeBytes(), 50 * 1024);

  const out = ring.toString();
  assert.equal(out.length, 50 * 1024);
  assert.equal(out.startsWith("A".repeat(20 * 1024)), true);
  assert.equal(out.endsWith("B".repeat(30 * 1024)), true);
});

test("TerminalSessionManager keeps container alive during grace window, replays buffer on reattach, and kills after grace expiry", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-term-grace-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  mkdirSync(join(root, workspaceId), { recursive: true });

  let createCount = 0;
  let killCount = 0;
  let removeCount = 0;
  const stream = new PassThrough();

  const mockDocker: DockerClient = {
    async ping() {
      return "OK";
    },
    async listContainers() {
      return [];
    },
    getContainer() {
      throw new Error("unused");
    },
    async createContainer() {
      createCount += 1;
      const container: SandboxContainer = {
        async attach() {
          return stream;
        },
        async start() {
          queueMicrotask(() => {
            stream.push("welcome$ ");
          });
        },
        async wait() {
          return await new Promise((resolveWait) => {
            const check = setInterval(() => {
              if (killCount > 0) {
                clearInterval(check);
                resolveWait({ StatusCode: 137 });
              }
            }, 15);
          });
        },
        async inspect() {
          return { State: { ExitCode: 0, OOMKilled: false } };
        },
        async resize() {},
        async kill() {
          killCount += 1;
        },
        async remove() {
          removeCount += 1;
        }
      };
      return container;
    }
  };

  const config = loadConfig({
    WORKSPACES_ROOT: root,
    TERMINAL_RECONNECT_GRACE_MS: "120",
    TERMINAL_IDLE_TIMEOUT_MS: "5000"
  });
  const server = createServer();
  const { sessionManager } = attachExecutionWebSocketServer(server, mockDocker, config);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  try {
    // 1. First client attaches and receives initial output
    const ws1 = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
    const msgs1: Array<Record<string, unknown>> = [];
    ws1.on("message", (raw) => msgs1.push(JSON.parse(raw.toString()) as Record<string, unknown>));
    await new Promise<void>((resolve) => ws1.once("open", resolve));

    ws1.send(
      JSON.stringify({
        type: "terminal:attach",
        workspaceId,
        sessionId: "tab-1",
        cols: 80,
        rows: 24
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(createCount, 1);
    assert.ok(msgs1.some((m) => m.type === "terminal:output" && m.data === "welcome$ "));

    // 2. Disconnect client 1: container stays alive during grace window
    ws1.close();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(killCount, 0);
    assert.equal(sessionManager.activeSessionCount, 1);

    // 3. Reattach client 2 within grace window: reuses container and replays buffer
    const ws2 = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
    const msgs2: Array<Record<string, unknown>> = [];
    ws2.on("message", (raw) => msgs2.push(JSON.parse(raw.toString()) as Record<string, unknown>));
    await new Promise<void>((resolve) => ws2.once("open", resolve));

    ws2.send(
      JSON.stringify({
        type: "terminal:attach",
        workspaceId,
        sessionId: "tab-1",
        cols: 80,
        rows: 24
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(createCount, 1);
    assert.ok(
      msgs2.some(
        (m) => m.type === "terminal:replay" && m.sessionId === "tab-1" && m.data === "welcome$ "
      )
    );

    // 4. Disconnect client 2 and wait past grace window -> container killed & removed
    ws2.close();
    await new Promise((r) => setTimeout(r, 180));
    assert.ok(killCount >= 1);
    assert.ok(removeCount >= 1);
    assert.equal(sessionManager.activeSessionCount, 0);
  } finally {
    await sessionManager.closeAll();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
});

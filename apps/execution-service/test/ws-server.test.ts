import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import WebSocket from "ws";
import { loadConfig } from "../src/config.js";
import type { DockerClient, SandboxContainer } from "../src/sandbox-runner.js";
import { attachExecutionWebSocketServer } from "../src/ws-server.js";

function encodeDockerFrame(streamType: 1 | 2, text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = streamType;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function collectMessages(ws: WebSocket): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  ws.on("message", (raw) => {
    messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
  });
  return messages;
}

async function waitForMessage(
  messages: Array<Record<string, unknown>>,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 2000
): Promise<Record<string, unknown>> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for WebSocket message");
}

test("execution-service WS handles terminal attach/input/resize/idle-timeout and streaming exec", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-ws-exec-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  mkdirSync(join(root, workspaceId), { recursive: true });
  writeFileSync(join(root, workspaceId, "main.py"), 'print("hi")\n');

  let resizedTo: { h: number; w: number } | undefined;
  let terminalKilled = false;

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
    async createContainer(opts) {
      const isTty = Boolean(opts.Tty);
      const stream = new PassThrough();

      const container: SandboxContainer = {
        async attach() {
          return stream;
        },
        async start() {
          if (isTty) {
            stream.on("data", (chunk: Buffer | string) => {
              const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk;
              if (text.includes("pwd")) {
                stream.push("/workspace\r\n");
              }
            });
          } else {
            queueMicrotask(() => {
              stream.write(encodeDockerFrame(1, "out-1\n"));
              stream.write(encodeDockerFrame(2, "err-1\n"));
              stream.end();
            });
          }
        },
        async wait() {
          if (isTty) {
            return await new Promise((resolveWait) => {
              const check = setInterval(() => {
                if (terminalKilled) {
                  clearInterval(check);
                  resolveWait({ StatusCode: 137 });
                }
              }, 20);
            });
          }
          return { StatusCode: 0 };
        },
        async inspect() {
          return { State: { ExitCode: 0, OOMKilled: false } };
        },
        async resize(size) {
          resizedTo = size;
        },
        async kill() {
          terminalKilled = true;
        },
        async remove() {}
      };
      return container;
    }
  };

  const config = loadConfig({
    WORKSPACES_ROOT: root,
    TERMINAL_IDLE_TIMEOUT_MS: "120"
  });
  const server = createServer();
  attachExecutionWebSocketServer(server, mockDocker, config);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws`);
  const messages = collectMessages(ws);
  await new Promise<void>((resolveOpen) => ws.once("open", resolveOpen));

  try {
    // 1. Invalid frame validation
    ws.send(JSON.stringify({ type: "terminal:resize", cols: 1, rows: 1 }));
    const errMsg = await waitForMessage(messages, (m) => m.type === "terminal:error");
    assert.equal(errMsg.code, "VALIDATION_ERROR");

    // 2. Streaming execution
    ws.send(
      JSON.stringify({
        type: "exec:start",
        executionId: "exec-1",
        workspaceId,
        language: "python",
        entryFile: "main.py"
      })
    );
    const stdoutMsg = await waitForMessage(messages, (m) => m.type === "exec:stdout");
    const stderrMsg = await waitForMessage(messages, (m) => m.type === "exec:stderr");
    const exitMsg = await waitForMessage(messages, (m) => m.type === "exec:exit");
    assert.equal(stdoutMsg.data, "out-1\n");
    assert.equal(stderrMsg.data, "err-1\n");
    assert.equal(exitMsg.exitCode, 0);

    // 3. Unsafe path execution error
    ws.send(
      JSON.stringify({
        type: "exec:start",
        executionId: "exec-bad",
        workspaceId,
        language: "python",
        entryFile: "../secret.py"
      })
    );
    const execErr = await waitForMessage(messages, (m) => m.type === "exec:error");
    assert.equal(execErr.code, "UNSAFE_PATH");

    // 4. Terminal attach, resize, input/output, and idle timeout
    ws.send(JSON.stringify({ type: "terminal:attach", workspaceId, cols: 100, rows: 30 }));
    await new Promise((r) => setTimeout(r, 30));
    ws.send(JSON.stringify({ type: "terminal:resize", cols: 120, rows: 40 }));
    ws.send(JSON.stringify({ type: "terminal:input", data: "pwd\n" }));
    const termOut = await waitForMessage(
      messages,
      (m) => m.type === "terminal:output" && String(m.data).includes("/workspace")
    );
    assert.ok(String(termOut.data).includes("/workspace"));
    assert.deepEqual(resizedTo, { w: 120, h: 40 });

    const termExit = await waitForMessage(messages, (m) => m.type === "terminal:exit");
    assert.equal(termExit.exitCode, 124);
  } finally {
    ws.close();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    rmSync(root, { recursive: true, force: true });
  }
});

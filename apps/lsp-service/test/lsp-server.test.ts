import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import jwt from "jsonwebtoken";
import WebSocket from "ws";
import { encodeLspFrame, LspFrameParser } from "../src/jsonrpc-framing.js";
import { attachLspWebSocketServer, createLspApp } from "../src/lsp-server.js";

const JWT_SECRET = "test-jwt-secret-must-be-at-least-32-chars";

function signToken(sub: string): string {
  return jwt.sign({ sub }, JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
}

function createFakeLanguageServer(): {
  proc: ChildProcessWithoutNullStreams;
  wasKilled: () => boolean;
} {
  const proc = new EventEmitter() as ChildProcessWithoutNullStreams;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let killed = false;

  const parser = new LspFrameParser();
  stdin.on("data", (chunk: Buffer | string) => {
    parser.push(chunk, (jsonText) => {
      const msg = JSON.parse(jsonText) as { id?: number; method?: string };
      if (msg.method === "initialize" && msg.id !== undefined) {
        stdout.write(
          encodeLspFrame(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: { capabilities: { completionProvider: {} } }
            })
          )
        );
      } else if (msg.method === "textDocument/completion" && msg.id !== undefined) {
        stdout.write(
          encodeLspFrame(
            JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: { items: [{ label: "console", detail: "global" }] }
            })
          )
        );
      }
    });
  });

  Object.assign(proc, {
    stdin,
    stdout,
    stderr,
    killed: false,
    kill() {
      killed = true;
      (proc as unknown as { killed: boolean }).killed = true;
      return true;
    }
  });

  return { proc, wasKilled: () => killed };
}

test("lsp-service rejects unauthenticated upgrades, blocks path traversal, and proxies JSON-RPC frames", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-lsp-test-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  mkdirSync(join(root, workspaceId), { recursive: true });

  const fakeBox: { current: ReturnType<typeof createFakeLanguageServer> | null } = {
    current: null
  };

  const app = createLspApp();
  const server = createServer(app);
  attachLspWebSocketServer(server, {
    jwtSecret: JWT_SECRET,
    workspacesRoot: root,
    spawnLanguageServer: () => {
      fakeBox.current = createFakeLanguageServer();
      return fakeBox.current.proc;
    }
  });

  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  try {
    // 1. Reject unauthenticated upgrade (401)
    await assert.rejects(
      () =>
        new Promise((_resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${addr.port}/ws?workspaceId=${workspaceId}&language=typescript`
          );
          ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
          ws.once("error", reject);
        }),
      /HTTP 401/
    );

    // 2. Authenticated connection proxies LSP JSON-RPC and blocks traversal URIs
    const token = signToken("user-1");
    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?workspaceId=${workspaceId}&language=typescript&token=${token}`
    );
    const received: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      received.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    await new Promise<void>((resolveOpen, rejectOpen) => {
      ws.once("open", resolveOpen);
      ws.once("error", rejectOpen);
    });

    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { rootUri: `file://${join(root, workspaceId)}` }
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(received.some((m) => m.id === 1 && "result" in m));

    // Path traversal URI must be rejected with JSON-RPC error -32602
    ws.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "textDocument/didOpen",
        params: { textDocument: { uri: "file:///etc/passwd" } }
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      received.some(
        (m) =>
          m.id === 2 &&
          typeof m.error === "object" &&
          m.error !== null &&
          (m.error as { code?: number }).code === -32602
      )
    );

    ws.close();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fakeBox.current?.wasKilled(), true);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    rmSync(root, { recursive: true, force: true });
  }
});

test("lsp-service reports missing language server binary gracefully", async () => {
  const root = mkdtempSync(join(tmpdir(), "cloud-ide-lsp-missing-"));
  const workspaceId = "507f1f77bcf86cd799439011";
  mkdirSync(join(root, workspaceId), { recursive: true });

  const server = createServer(createLspApp());
  attachLspWebSocketServer(server, {
    jwtSecret: JWT_SECRET,
    workspacesRoot: root,
    spawnLanguageServer: () => {
      const proc = new EventEmitter() as ChildProcessWithoutNullStreams;
      Object.assign(proc, {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        killed: false,
        kill: () => true
      });
      queueMicrotask(() => {
        const err = new Error("spawn ENOENT") as NodeJS.ErrnoException;
        err.code = "ENOENT";
        proc.emit("error", err);
      });
      return proc;
    }
  });

  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  try {
    const token = signToken("user-1");
    const ws = new WebSocket(
      `ws://127.0.0.1:${addr.port}/ws?workspaceId=${workspaceId}&language=python&token=${token}`
    );
    const messages: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    await new Promise<void>((resolveClose) => ws.once("close", () => resolveClose()));
    assert.ok(messages.some((m) => m.method === "window/showMessage"));
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
    rmSync(root, { recursive: true, force: true });
  }
});

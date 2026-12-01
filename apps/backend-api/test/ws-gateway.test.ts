import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import jwt from "jsonwebtoken";
import { MongoMemoryServer } from "mongodb-memory-server";
import WebSocket, { type WebSocketServer as WsServerType } from "ws";

const WebSocketServer =
  (WebSocket as unknown as { WebSocketServer?: typeof WsServerType; Server: typeof WsServerType })
    .WebSocketServer ??
  (WebSocket as unknown as { Server: typeof WsServerType }).Server;
import { createApp } from "../src/app.js";
import { connectToDatabase, disconnectFromDatabase } from "../src/database.js";
import { ExecutionJob, Workspace } from "../src/models.js";
import { attachWebSocketGateway } from "../src/ws-gateway.js";

const JWT_SECRET = "test-jwt-secret-must-be-at-least-32-chars";

function signToken(sub: string): string {
  return jwt.sign({ sub }, JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
}

test("backend-api WS gateway enforces JWT auth, workspace ownership, proxies frames, and persists ExecutionJob", async () => {
  const mongod = await MongoMemoryServer.create();
  await connectToDatabase(mongod.getUri());

  const upstreamServer = createServer();
  const upstreamWss = new WebSocketServer({ server: upstreamServer, path: "/ws" });
  upstreamWss.on("connection", (ws) => {
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; executionId?: string };
      if (msg.type === "terminal:input") {
        ws.send(JSON.stringify({ type: "terminal:output", data: "echo:ok" }));
      } else if (msg.type === "exec:start" && msg.executionId) {
        ws.send(JSON.stringify({ type: "exec:stdout", executionId: msg.executionId, data: "hello\n" }));
        ws.send(
          JSON.stringify({
            type: "exec:exit",
            executionId: msg.executionId,
            exitCode: 0,
            durationMs: 25,
            timedOut: false,
            oomKilled: false
          })
        );
      }
    });
  });

  await new Promise<void>((resolveListen) => upstreamServer.listen(0, "127.0.0.1", resolveListen));
  const upstreamAddr = upstreamServer.address();
  assert.ok(upstreamAddr && typeof upstreamAddr !== "string");

  const apiApp = createApp({ jwtSecret: JWT_SECRET });
  const apiServer = createServer(apiApp);
  attachWebSocketGateway(apiServer, {
    jwtSecret: JWT_SECRET,
    executionServiceWsUrl: `ws://127.0.0.1:${upstreamAddr.port}/ws`
  });
  await new Promise<void>((resolveListen) => apiServer.listen(0, "127.0.0.1", resolveListen));
  const apiAddr = apiServer.address();
  assert.ok(apiAddr && typeof apiAddr !== "string");

  try {
    const ownedWorkspace = await Workspace.create({ ownerId: "user-1", name: "Owned" });
    const otherWorkspace = await Workspace.create({ ownerId: "user-2", name: "Other" });

    // 1. Reject missing token (401)
    await assert.rejects(
      () =>
        new Promise((_resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${apiAddr.port}/ws/workspaces/${ownedWorkspace._id}`
          );
          ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
          ws.once("error", reject);
        }),
      /HTTP 401/
    );

    // 2. Reject non-owner workspace (403)
    const user1Token = signToken("user-1");
    await assert.rejects(
      () =>
        new Promise((_resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${apiAddr.port}/ws/workspaces/${otherWorkspace._id}?token=${user1Token}`
          );
          ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
          ws.once("error", reject);
        }),
      /HTTP 403/
    );

    // 3. Authenticated owner connects, proxies terminal & exec, and persists ExecutionJob
    const ws = new WebSocket(
      `ws://127.0.0.1:${apiAddr.port}/ws/workspaces/${ownedWorkspace._id}?token=${user1Token}`
    );
    const received: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      received.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    await new Promise<void>((resolveOpen) => ws.once("open", resolveOpen));

    // Cross-workspace exec:start is blocked
    ws.send(
      JSON.stringify({
        type: "exec:start",
        workspaceId: String(otherWorkspace._id),
        language: "python",
        entryFile: "main.py"
      })
    );
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(received.some((m) => m.type === "exec:error" && m.code === "FORBIDDEN_WORKSPACE"));

    // Terminal input proxied
    ws.send(JSON.stringify({ type: "terminal:input", data: "ls\n" }));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(received.some((m) => m.type === "terminal:output" && m.data === "echo:ok"));

    // Valid exec:start proxied and persisted
    ws.send(
      JSON.stringify({
        type: "exec:start",
        executionId: "job-exec-1",
        workspaceId: String(ownedWorkspace._id),
        language: "python",
        entryFile: "main.py"
      })
    );
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(received.some((m) => m.type === "exec:stdout" && m.data === "hello\n"));
    assert.ok(received.some((m) => m.type === "exec:exit" && m.exitCode === 0));

    const persistedJob = await ExecutionJob.findOne({ workspaceId: ownedWorkspace._id }).lean();
    assert.ok(persistedJob);
    assert.equal(persistedJob.status, "succeeded");
    assert.equal(persistedJob.exitCode, 0);

    ws.close();
  } finally {
    await new Promise<void>((resolveClose) => apiServer.close(() => resolveClose()));
    await new Promise<void>((resolveClose) => upstreamServer.close(() => resolveClose()));
    await disconnectFromDatabase();
    await mongod.stop();
  }
});

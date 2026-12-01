import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import jwt from "jsonwebtoken";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket from "ws";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { attachCollabWebSocketServer, createCollabApp } from "../src/collab-server.js";

const JWT_SECRET = "test-jwt-secret-must-be-at-least-32-chars";

function signToken(sub: string): string {
  return jwt.sign({ sub }, JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
}

function connectYjsClient(url: string, doc: Y.Doc): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";

    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === ws || ws.readyState !== WebSocket.OPEN) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      ws.send(encoding.toUint8Array(encoder));
    });

    ws.on("message", (raw: ArrayBuffer | Buffer) => {
      const data = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw);
      const decoder = decoding.createDecoder(data);
      const msgType = decoding.readVarUint(decoder);
      if (msgType === 0) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        syncProtocol.readSyncMessage(decoder, encoder, doc, ws);
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(encoder));
        }
      }
    });

    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

test("collab-service rejects unauthorized upgrades, converges two Yjs clients, and garbage-collects empty rooms", async () => {
  const app = createCollabApp();
  const server = createServer(app);
  const { rooms } = attachCollabWebSocketServer(server, { jwtSecret: JWT_SECRET });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  const roomName = "507f1f77bcf86cd799439011:main.ts";

  try {
    // 1. Reject missing token (401)
    await assert.rejects(
      () =>
        new Promise((_resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/${roomName}`);
          ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
          ws.once("error", reject);
        }),
      /HTTP 401/
    );

    // 2. Two authenticated clients converge on concurrent edits
    const docA = new Y.Doc();
    const docB = new Y.Doc();
    const tokenA = signToken("user-a");
    const tokenB = signToken("user-b");

    const wsA = await connectYjsClient(
      `ws://127.0.0.1:${addr.port}/${roomName}?token=${tokenA}`,
      docA
    );
    const wsB = await connectYjsClient(
      `ws://127.0.0.1:${addr.port}/${roomName}?token=${tokenB}`,
      docB
    );

    assert.equal(rooms.size, 1);

    docA.getText("monaco").insert(0, "hello ");
    await new Promise((r) => setTimeout(r, 50));
    docB.getText("monaco").insert(6, "world");
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(docA.getText("monaco").toString(), "hello world");
    assert.equal(docB.getText("monaco").toString(), "hello world");

    // 3. Room is garbage-collected after both clients disconnect
    wsA.close();
    wsB.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(rooms.size, 0);

    docA.destroy();
    docB.destroy();
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("collab-service rejects non-member upgrades with 403 when verifyWorkspaceAccess denies", async () => {
  const server = createServer(createCollabApp());
  attachCollabWebSocketServer(server, {
    jwtSecret: JWT_SECRET,
    verifyWorkspaceAccess: async () => null
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");

  try {
    const token = signToken("outsider");
    await assert.rejects(
      () =>
        new Promise((_resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${addr.port}/507f1f77bcf86cd799439011:main.ts?token=${token}`
          );
          ws.once("unexpected-response", (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
          ws.once("error", reject);
        }),
      /HTTP 403/
    );
  } finally {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

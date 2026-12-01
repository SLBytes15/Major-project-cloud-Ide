import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import WebSocket, { type WebSocketServer as WsServerType } from "ws";
import * as awarenessProtocol from "y-protocols/awareness";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import { HealthResponseSchema, type WorkspaceRole } from "@cloud-ide/shared";

const WebSocketServer =
  (WebSocket as unknown as { WebSocketServer?: typeof WsServerType; Server: typeof WsServerType })
    .WebSocketServer ??
  (WebSocket as unknown as { Server: typeof WsServerType }).Server;

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const ROOM_NAME_PATTERN = /^[a-f\d]{24}:.+$/i;

export interface CollabRoom {
  name: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  conns: Map<WebSocket, Set<number>>;
}

export interface CollabServerOptions {
  jwtSecret: string;
  rooms?: Map<string, CollabRoom>;
  verifyWorkspaceAccess?: (
    workspaceId: string,
    token: string
  ) => Promise<WorkspaceRole | null>;
}

function extractToken(authorizationHeader: string | undefined, url: URL): string | null {
  const bearerMatch = authorizationHeader?.match(/^Bearer ([A-Za-z0-9._~-]+)$/);
  if (bearerMatch?.[1]) return bearerMatch[1];
  const queryToken = url.searchParams.get("token");
  if (queryToken && /^[A-Za-z0-9._~-]+$/.test(queryToken)) return queryToken;
  return null;
}

function verifyJwtSubject(token: string, jwtSecret: string): string | null {
  try {
    const payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

/**
 * Extracts room name from `y-websocket` client URL (`/ws/<roomName>` or `/<roomName>`).
 */
function extractRoomName(pathname: string): string | null {
  const trimmed = pathname.replace(/^\/+/, "");
  const segments = trimmed.split("/").filter(Boolean);
  const rawRoom = segments.length > 0 ? segments[segments.length - 1]! : "";
  const decoded = decodeURIComponent(rawRoom);
  return ROOM_NAME_PATTERN.test(decoded) ? decoded : null;
}

export function createCollabApp(): express.Express {
  const app = express();
  app.get("/health/live", (_req, res) => {
    res.json(HealthResponseSchema.parse({ status: "ok", service: "collab-service" }));
  });
  return app;
}

function broadcast(room: CollabRoom, message: Uint8Array, exclude?: WebSocket): void {
  for (const conn of room.conns.keys()) {
    if (conn !== exclude && conn.readyState === WebSocket.OPEN) {
      conn.send(message);
    }
  }
}

function getOrCreateRoom(rooms: Map<string, CollabRoom>, roomName: string): CollabRoom {
  const existing = rooms.get(roomName);
  if (existing) return existing;

  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const room: CollabRoom = {
    name: roomName,
    doc,
    awareness,
    conns: new Map()
  };

  doc.on("update", (update: Uint8Array, origin: unknown) => {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    const exclude = origin instanceof WebSocket ? origin : undefined;
    broadcast(room, encoding.toUint8Array(encoder), exclude);
  });

  awareness.on(
    "update",
    (
      { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
      origin: unknown
    ) => {
      const changedClients = added.concat(updated, removed);
      if (origin instanceof WebSocket) {
        const controlledIds = room.conns.get(origin);
        if (controlledIds) {
          for (const id of added) controlledIds.add(id);
          for (const id of removed) controlledIds.delete(id);
        }
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients)
      );
      broadcast(room, encoding.toUint8Array(encoder));
    }
  );

  rooms.set(roomName, room);
  return room;
}

export function attachCollabWebSocketServer(
  server: Server,
  options: CollabServerOptions
): { wss: WsServerType; rooms: Map<string, CollabRoom> } {
  if (options.jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  const rooms = options.rooms ?? new Map<string, CollabRoom>();
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const token = extractToken(req.headers.authorization, url);
      const userId = token ? verifyJwtSubject(token, options.jwtSecret) : null;
      if (!userId || !token) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      const roomName = extractRoomName(url.pathname);
      if (!roomName) {
        socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
        socket.destroy();
        return;
      }

      let role: WorkspaceRole = "editor";
      if (options.verifyWorkspaceAccess) {
        const workspaceId = roomName.split(":")[0]!;
        const verifiedRole = await options.verifyWorkspaceAccess(workspaceId, token);
        if (!verifiedRole) {
          socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
          socket.destroy();
          return;
        }
        role = verifiedRole;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, { roomName, role });
      });
    })().catch(() => {
      socket.write("HTTP/1.1 500 Internal Server Error\r\n\r\n");
      socket.destroy();
    });
  });

  wss.on("connection", (ws: WebSocket, context: { roomName: string; role: WorkspaceRole }) => {
    const room = getOrCreateRoom(rooms, context.roomName);
    room.conns.set(ws, new Set());
    ws.binaryType = "arraybuffer";

    // Send initial SyncStep1
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, room.doc);
    ws.send(encoding.toUint8Array(syncEncoder));

    // Send existing awareness states if any
    const awarenessStates = room.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys()))
      );
      ws.send(encoding.toUint8Array(awarenessEncoder));
    }

    ws.on("message", (raw: ArrayBuffer | Buffer) => {
      const data = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        if (context.role === "viewer") {
          return;
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(encoder));
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          room.awareness,
          decoding.readVarUint8Array(decoder),
          ws
        );
      }
    });

    ws.on("close", () => {
      const controlledIds = room.conns.get(ws);
      room.conns.delete(ws);
      if (controlledIds && controlledIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(controlledIds), null);
      }
      // Garbage-collect empty rooms
      if (room.conns.size === 0) {
        room.awareness.destroy();
        room.doc.destroy();
        rooms.delete(room.name);
      }
    });
  });

  return { wss, rooms };
}

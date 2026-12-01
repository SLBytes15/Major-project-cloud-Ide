import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import WebSocket, { type WebSocketServer as WsServerType } from "ws";
import { WsClientMessageSchema, WsServerMessageSchema } from "@cloud-ide/shared";
import { ExecutionJob, Workspace } from "./models.js";
import type { WorkspaceWatcherManager } from "./services/workspace-watcher.js";

const WebSocketServer =
  (WebSocket as unknown as { WebSocketServer?: typeof WsServerType; Server: typeof WsServerType })
    .WebSocketServer ??
  (WebSocket as unknown as { Server: typeof WsServerType }).Server;

export interface WebSocketGatewayOptions {
  jwtSecret: string;
  executionServiceWsUrl: string;
  executionInternalToken?: string | undefined;
  watcherManager?: WorkspaceWatcherManager | undefined;
}

const WORKSPACE_WS_PATH = /^\/ws\/workspaces\/([a-f\d]{24})$/i;

function extractToken(authorizationHeader: string | undefined, url: URL): string | null {
  const bearerMatch = authorizationHeader?.match(/^Bearer ([A-Za-z0-9._~-]+)$/);
  if (bearerMatch?.[1]) {
    return bearerMatch[1];
  }
  const queryToken = url.searchParams.get("token");
  if (queryToken && /^[A-Za-z0-9._~-]+$/.test(queryToken)) {
    return queryToken;
  }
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

export function attachWebSocketGateway(
  server: Server,
  options: WebSocketGatewayOptions
): WsServerType {
  if (options.jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const match = url.pathname.match(WORKSPACE_WS_PATH);
      if (!match?.[1]) {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }
      const workspaceId = match[1];

      const token = extractToken(req.headers.authorization, url);
      const userId = token ? verifyJwtSubject(token, options.jwtSecret) : null;
      if (!userId) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      const workspace = await Workspace.findOne({
        _id: workspaceId,
        $or: [{ ownerId: userId }, { "collaborators.userId": userId }]
      })
        .select("_id ownerId collaborators")
        .lean()
        .exec();
      if (!workspace) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }

      const role =
        workspace.ownerId === userId
          ? "owner"
          : workspace.collaborators?.find((c) => c.userId === userId)?.role ?? "viewer";

      wss.handleUpgrade(req, socket, head, (clientWs) => {
        wss.emit("connection", clientWs, { workspaceId, userId, role });
      });
    })().catch(() => {
      socket.write("HTTP/1.1 500 Internal Server Error\r\n\r\n");
      socket.destroy();
    });
  });

  wss.on(
    "connection",
    (
      clientWs: WebSocket,
      context: { workspaceId: string; userId: string; role: string }
    ) => {
      const { workspaceId, userId, role } = context;
      options.watcherManager?.addClient(workspaceId, clientWs);
      const upstreamHeaders = options.executionInternalToken
        ? { "x-internal-token": options.executionInternalToken }
        : undefined;

      const upstreamWs = new WebSocket(options.executionServiceWsUrl, {
        ...(upstreamHeaders ? { headers: upstreamHeaders } : {})
      });

      const pendingFrames: string[] = [];
      const activeJobs = new Map<string, string>();

      const sendToUpstream = (payload: string) => {
        if (upstreamWs.readyState === WebSocket.OPEN) {
          upstreamWs.send(payload);
        } else if (upstreamWs.readyState === WebSocket.CONNECTING) {
          pendingFrames.push(payload);
        }
      };

      upstreamWs.on("open", () => {
        while (pendingFrames.length > 0 && upstreamWs.readyState === WebSocket.OPEN) {
          const frame = pendingFrames.shift()!;
          upstreamWs.send(frame);
        }
      });

      upstreamWs.on("message", (raw) => {
        const text = raw.toString();
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          return;
        }

        const parsed = WsServerMessageSchema.safeParse(parsedJson);
        if (!parsed.success) return;

        const msg = parsed.data;
        if (msg.type === "exec:exit") {
          const jobId = activeJobs.get(msg.executionId);
          if (jobId) {
            activeJobs.delete(msg.executionId);
            const succeeded = !msg.timedOut && !msg.oomKilled && msg.exitCode === 0;
            void ExecutionJob.findByIdAndUpdate(jobId, {
              status: succeeded ? "succeeded" : "failed",
              exitCode: msg.exitCode
            }).catch(() => undefined);
          }
        } else if (msg.type === "exec:error" && msg.executionId) {
          const jobId = activeJobs.get(msg.executionId);
          if (jobId) {
            activeJobs.delete(msg.executionId);
            void ExecutionJob.findByIdAndUpdate(jobId, {
              status: "failed"
            }).catch(() => undefined);
          }
        }

        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(text);
        }
      });

      upstreamWs.on("error", () => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(
            JSON.stringify({
              type: "terminal:error",
              code: "UPSTREAM_UNAVAILABLE",
              message: "Execution service is unavailable"
            })
          );
          clientWs.close(1011, "Upstream execution service error");
        }
      });

      upstreamWs.on("close", () => {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.close();
        }
      });

      clientWs.on("message", async (raw) => {
        let json: unknown;
        try {
          json = JSON.parse(raw.toString());
        } catch {
          clientWs.send(
            JSON.stringify({
              type: "terminal:error",
              code: "INVALID_JSON",
              message: "WebSocket payload must be valid JSON"
            })
          );
          return;
        }

        const parsed = WsClientMessageSchema.safeParse(json);
        if (!parsed.success) {
          clientWs.send(
            JSON.stringify({
              type: "terminal:error",
              code: "VALIDATION_ERROR",
              message: "Invalid WebSocket message schema"
            })
          );
          return;
        }

        const msg = parsed.data;

        if (
          (msg.type === "terminal:attach" || msg.type === "exec:start") &&
          msg.workspaceId !== workspaceId
        ) {
          clientWs.send(
            JSON.stringify({
              type: msg.type === "exec:start" ? "exec:error" : "terminal:error",
              code: "FORBIDDEN_WORKSPACE",
              message: "Workspace ID does not match authenticated session"
            })
          );
          return;
        }

        if (role === "viewer") {
          clientWs.send(
            JSON.stringify({
              type: msg.type === "exec:start" ? "exec:error" : "terminal:error",
              code: "FORBIDDEN_ROLE",
              message: "Read-only viewers cannot run code or open a terminal"
            })
          );
          return;
        }

        if (msg.type === "exec:start") {
          const executionId = msg.executionId ?? randomUUID();
          try {
            const job = await ExecutionJob.create({
              workspaceId,
              requesterId: userId,
              language: msg.language,
              status: "running"
            });
            activeJobs.set(executionId, String(job._id));
          } catch {
            // Continue forwarding even if job metadata persistence fails transiently.
          }
          sendToUpstream(JSON.stringify({ ...msg, executionId }));
          return;
        }

        sendToUpstream(JSON.stringify(msg));
      });

      clientWs.on("close", () => {
        options.watcherManager?.removeClient(workspaceId, clientWs);
        if (
          upstreamWs.readyState === WebSocket.OPEN ||
          upstreamWs.readyState === WebSocket.CONNECTING
        ) {
          upstreamWs.close();
        }
      });
    }
  );

  return wss;
}

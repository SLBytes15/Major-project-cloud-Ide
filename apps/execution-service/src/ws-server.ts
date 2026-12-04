import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import WebSocket, { type WebSocketServer as WsServerType } from "ws";
import { WsClientMessageSchema, type WsServerMessage } from "@cloud-ide/shared";
import type { ExecutionConfig } from "./config.js";
import { UnsafePathError } from "./path-safety.js";
import { runStreamingExecution, type DockerClient } from "./sandbox-runner.js";
import { TerminalSessionManager } from "./terminal-session-manager.js";

const WebSocketServer =
  (WebSocket as unknown as { WebSocketServer?: typeof WsServerType; Server: typeof WsServerType })
    .WebSocketServer ??
  (WebSocket as unknown as { Server: typeof WsServerType }).Server;

function sendWsMessage(ws: WebSocket, message: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

export function attachExecutionWebSocketServer(
  server: Server,
  docker: DockerClient,
  config: ExecutionConfig
): { wss: WsServerType; sessionManager: TerminalSessionManager } {
  const wss = new WebSocketServer({ noServer: true });
  const sessionManager = new TerminalSessionManager(docker, config);

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    if (config.internalToken) {
      const token = req.headers["x-internal-token"];
      if (token !== config.internalToken) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    ws.on("message", async (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        sendWsMessage(ws, {
          type: "terminal:error",
          code: "INVALID_JSON",
          message: "WebSocket payload must be valid JSON"
        });
        return;
      }

      const parsed = WsClientMessageSchema.safeParse(json);
      if (!parsed.success) {
        sendWsMessage(ws, {
          type: "terminal:error",
          code: "VALIDATION_ERROR",
          message: "Invalid WebSocket message schema"
        });
        return;
      }

      const msg = parsed.data;

      if (msg.type === "terminal:attach") {
        try {
          await sessionManager.attach({
            ws,
            workspaceId: msg.workspaceId,
            sessionId: msg.sessionId,
            cols: msg.cols,
            rows: msg.rows
          });
        } catch (error) {
          const message = error instanceof UnsafePathError
            ? error.message
            : "Failed to start interactive terminal";
          sendWsMessage(ws, {
            type: "terminal:error",
            code: error instanceof UnsafePathError ? error.code : "TERMINAL_START_FAILED",
            message
          });
        }
        return;
      }

      if (msg.type === "terminal:input") {
        const sent = sessionManager.sendInput(ws, msg.data);
        if (!sent) {
          sendWsMessage(ws, {
            type: "terminal:error",
            code: "TERMINAL_NOT_ATTACHED",
            message: "No active terminal session"
          });
        }
        return;
      }

      if (msg.type === "terminal:resize") {
        await sessionManager.resize(ws, msg.cols, msg.rows);
        return;
      }

      if (msg.type === "exec:start") {
        const executionId = msg.executionId ?? randomUUID();
        try {
          const result = await runStreamingExecution(
            docker,
            config,
            { ...msg, executionId },
            {
              onStdout: (data) => {
                sendWsMessage(ws, { type: "exec:stdout", executionId, data });
              },
              onStderr: (data) => {
                sendWsMessage(ws, { type: "exec:stderr", executionId, data });
              },
              onTelemetry: (telemetry) => {
                sendWsMessage(ws, telemetry);
              }
            }
          );

          sendWsMessage(ws, {
            type: "exec:exit",
            executionId: result.executionId,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            timedOut: result.timedOut,
            oomKilled: result.oomKilled
          });
        } catch (error) {
          console.error("[execution-service] exec:start failed:", error);
          sendWsMessage(ws, {
            type: "exec:error",
            executionId,
            code: error instanceof UnsafePathError ? error.code : "EXECUTION_FAILED",
            message: error instanceof UnsafePathError ? error.message : "Sandbox execution failed"
          });
        }
      }
    });

    ws.on("close", () => {
      sessionManager.detachClient(ws);
    });
  });

  return { wss, sessionManager };
}

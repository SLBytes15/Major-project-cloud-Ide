import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { Server } from "node:http";
import express from "express";
import jwt from "jsonwebtoken";
import WebSocket, { type WebSocketServer as WsServerType } from "ws";
import { HealthResponseSchema } from "@cloud-ide/shared";
import { encodeLspFrame, LspFrameParser } from "./jsonrpc-framing.js";
import {
  resolveWorkspaceRoot,
  sanitizeInitializeParams,
  UnsafeLspPathError,
  validateLspUri
} from "./path-safety.js";

const WebSocketServer =
  (WebSocket as unknown as { WebSocketServer?: typeof WsServerType; Server: typeof WsServerType })
    .WebSocketServer ??
  (WebSocket as unknown as { Server: typeof WsServerType }).Server;

export type LspLanguage = "typescript" | "javascript" | "python";

export interface LspServerOptions {
  jwtSecret: string;
  workspacesRoot: string;
  idleTimeoutMs?: number;
  spawnLanguageServer?: (
    language: LspLanguage,
    cwd: string
  ) => ChildProcessWithoutNullStreams;
}

export function defaultSpawnLanguageServer(
  language: LspLanguage,
  cwd: string
): ChildProcessWithoutNullStreams {
  if (language === "typescript" || language === "javascript") {
    return spawn("typescript-language-server", ["--stdio"], { cwd, stdio: "pipe" });
  }
  return spawn("pyright-langserver", ["--stdio"], { cwd, stdio: "pipe" });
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

function parseLanguage(raw: string | null): LspLanguage | null {
  if (raw === "typescript" || raw === "javascript" || raw === "python") {
    return raw;
  }
  return null;
}

export function createLspApp(): express.Express {
  const app = express();
  app.get("/health/live", (_req, res) => {
    res.json(HealthResponseSchema.parse({ status: "ok", service: "lsp-service" }));
  });
  return app;
}

export function attachLspWebSocketServer(
  server: Server,
  options: LspServerOptions
): WsServerType {
  if (options.jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  const idleTimeoutMs = options.idleTimeoutMs ?? 10 * 60 * 1000;
  const spawnServer = options.spawnLanguageServer ?? defaultSpawnLanguageServer;
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws" && url.pathname !== "/lsp" && url.pathname !== "/") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    const token = extractToken(req.headers.authorization, url);
    const userId = token ? verifyJwtSubject(token, options.jwtSecret) : null;
    if (!userId) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    const workspaceId = url.searchParams.get("workspaceId") ?? "";
    const language = parseLanguage(url.searchParams.get("language"));
    if (!language) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    let workspaceRealPath: string;
    try {
      workspaceRealPath = resolveWorkspaceRoot(options.workspacesRoot, workspaceId);
    } catch {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, { workspaceRealPath, language });
    });
  });

  wss.on(
    "connection",
    (ws: WebSocket, context: { workspaceRealPath: string; language: LspLanguage }) => {
      const { workspaceRealPath, language } = context;
      let child: ChildProcessWithoutNullStreams | null = null;
      let idleTimer: NodeJS.Timeout | null = null;
      const parser = new LspFrameParser();

      const cleanup = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        if (child && !child.killed) {
          child.kill("SIGKILL");
        }
        child = null;
      };

      const resetIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          cleanup();
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, "LSP idle timeout");
          }
        }, idleTimeoutMs);
        idleTimer.unref();
      };

      try {
        child = spawnServer(language, workspaceRealPath);
      } catch {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              method: "window/showMessage",
              params: {
                type: 1,
                message: `Language server for ${language} is not available`
              }
            })
          );
          ws.close(1011, "Language server unavailable");
        }
        return;
      }

      resetIdleTimer();

      child.stdout.on("data", (chunk: Buffer | string) => {
        resetIdleTimer();
        parser.push(chunk, (jsonText) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(jsonText);
          }
        });
      });

      child.on("error", (err: NodeJS.ErrnoException) => {
        if (ws.readyState === WebSocket.OPEN) {
          const message =
            err.code === "ENOENT"
              ? `Language server binary for ${language} is not installed`
              : `Language server error: ${err.message}`;
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              method: "window/showMessage",
              params: { type: 1, message }
            })
          );
          ws.close(1011, "Language server spawn error");
        }
        cleanup();
      });

      child.on("exit", () => {
        cleanup();
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1000, "Language server exited");
        }
      });

      ws.on("message", (raw) => {
        resetIdleTimer();
        if (!child || !child.stdin.writable) return;

        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        } catch {
          return;
        }

        try {
          if (
            msg.method === "initialize" &&
            msg.params &&
            typeof msg.params === "object"
          ) {
            msg.params = sanitizeInitializeParams(
              workspaceRealPath,
              msg.params as Record<string, unknown>
            );
          } else if (
            msg.params &&
            typeof msg.params === "object" &&
            "textDocument" in msg.params &&
            msg.params.textDocument &&
            typeof msg.params.textDocument === "object" &&
            "uri" in msg.params.textDocument &&
            typeof msg.params.textDocument.uri === "string"
          ) {
            (msg.params.textDocument as Record<string, unknown>).uri = validateLspUri(
              workspaceRealPath,
              msg.params.textDocument.uri
            );
          }
        } catch (error) {
          if (error instanceof UnsafeLspPathError && "id" in msg && msg.id !== undefined) {
            ws.send(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                error: { code: -32602, message: error.message }
              })
            );
          }
          return;
        }

        child.stdin.write(encodeLspFrame(JSON.stringify(msg)));
      });

      ws.on("close", cleanup);
    }
  );

  return wss;
}

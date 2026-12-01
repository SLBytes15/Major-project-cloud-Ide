import { resolve } from "node:path";
import { attachLspWebSocketServer, createLspApp } from "./lsp-server.js";

function start(): void {
  const jwtSecret = process.env.JWT_SECRET;
  const workspacesRoot = resolve(process.env.WORKSPACES_ROOT ?? "./workspaces");
  const port = Number(process.env.PORT ?? 4002);

  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port");
  }

  const app = createLspApp();
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`lsp-service listening on port ${port}`);
  });
  attachLspWebSocketServer(server, { jwtSecret, workspacesRoot });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start();

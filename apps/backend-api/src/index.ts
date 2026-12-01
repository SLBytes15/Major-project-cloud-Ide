import { createApp } from "./app.js";
import { connectToDatabase, disconnectFromDatabase } from "./database.js";
import { WorkspaceWatcherManager } from "./services/workspace-watcher.js";
import { attachWebSocketGateway } from "./ws-gateway.js";

async function start(): Promise<void> {
  const mongoUri = process.env.MONGODB_URI;
  const jwtSecret = process.env.JWT_SECRET;
  const workspacesRoot = process.env.WORKSPACES_ROOT;
  const executionServiceWsUrl =
    process.env.EXECUTION_SERVICE_WS_URL ?? "ws://execution-service:4001/ws";
  const executionInternalToken = process.env.EXECUTION_INTERNAL_TOKEN;
  const port = Number(process.env.PORT ?? 4000);

  if (!mongoUri) {
    throw new Error("MONGODB_URI must be configured");
  }
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port");
  }

  await connectToDatabase(mongoUri);
  const app = createApp({
    jwtSecret,
    ...(workspacesRoot ? { workspacesRoot } : {})
  });
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`backend-api listening on port ${port}`);
  });
  const watcherManager = new WorkspaceWatcherManager(workspacesRoot ?? "workspace-data");
  attachWebSocketGateway(server, {
    jwtSecret,
    executionServiceWsUrl,
    watcherManager,
    ...(executionInternalToken ? { executionInternalToken } : {})
  });

  const shutdown = (): void => {
    server.close((error) => {
      if (error) {
        console.error("Failed to close HTTP server", error);
        process.exitCode = 1;
      }
      void disconnectFromDatabase().catch((disconnectError: unknown) => {
        console.error("Failed to disconnect from MongoDB", disconnectError);
        process.exitCode = 1;
      });
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

void start().catch((error: unknown) => {
  console.error("backend-api failed to start", error);
  process.exitCode = 1;
});

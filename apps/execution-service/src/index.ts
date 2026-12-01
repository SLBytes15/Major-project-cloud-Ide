import Dockerode from "dockerode";
import { createExecutionApp } from "./app.js";
import { loadConfig } from "./config.js";
import { cleanupOrphanContainers, type DockerClient } from "./sandbox-runner.js";
import { attachExecutionWebSocketServer } from "./ws-server.js";

async function start(): Promise<void> {
  const config = loadConfig();
  const docker = new Dockerode() as unknown as DockerClient;

  try {
    const removed = await cleanupOrphanContainers(docker);
    if (removed > 0) {
      console.log(`Cleaned up ${removed} orphan sandbox container(s) on startup`);
    }
  } catch (error) {
    console.warn("Unable to clean up orphan containers on startup:", error);
  }

  const app = createExecutionApp(docker, config);
  const server = app.listen(config.port, () => {
    console.log(`execution-service listening on port ${config.port}`);
  });
  const { sessionManager } = attachExecutionWebSocketServer(server, docker, config);

  const shutdown = () => {
    void sessionManager.closeAll().finally(() => {
      server.close(() => {
        process.exit(0);
      });
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error("Failed to start execution-service:", error);
  process.exit(1);
});

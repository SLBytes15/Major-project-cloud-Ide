import { attachCollabWebSocketServer, createCollabApp } from "./collab-server.js";

function start(): void {
  const jwtSecret = process.env.JWT_SECRET;
  const port = Number(process.env.PORT ?? 4003);

  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port");
  }

  const backendApiUrl = process.env.BACKEND_API_URL;
  const app = createCollabApp();
  const server = app.listen(port, "0.0.0.0", () => {
    console.log(`collab-service listening on port ${port}`);
  });
  attachCollabWebSocketServer(server, {
    jwtSecret,
    ...(backendApiUrl
      ? {
          verifyWorkspaceAccess: async (workspaceId: string, token: string) => {
            try {
              const res = await fetch(
                `${backendApiUrl}/workspaces/${encodeURIComponent(workspaceId)}`,
                { headers: { Authorization: `Bearer ${token}` } }
              );
              if (!res.ok) return null;
              const data = (await res.json()) as { role?: "owner" | "editor" | "viewer" };
              return data.role ?? "editor";
            } catch {
              return null;
            }
          }
        }
      : {})
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start();

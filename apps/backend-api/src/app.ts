import express from "express";
import { HealthResponseSchema } from "@cloud-ide/shared";
import { requireJwtUser } from "./auth.js";
import { errorHandler } from "./errors.js";
import { createAuthRouter } from "./routes/auth.js";
import { createWorkspaceRouter } from "./routes/workspaces.js";

export interface AppOptions {
  jwtSecret?: string;
  workspacesRoot?: string;
}

export function createApp(options: AppOptions = {}) {
  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }
  const workspacesRoot =
    options.workspacesRoot ?? process.env.WORKSPACES_ROOT ?? "workspace-data";

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/health/live", (_request, response) => {
    response.json(HealthResponseSchema.parse({
      status: "ok",
      service: "backend-api"
    }));
  });

  app.use("/auth", createAuthRouter(jwtSecret));
  app.use(requireJwtUser(jwtSecret));
  app.use("/workspaces", createWorkspaceRouter(workspacesRoot));
  app.use((_request, response) => {
    response.status(404).json({
      error: { code: "NOT_FOUND", message: "Route was not found" }
    });
  });
  app.use(errorHandler);

  return app;
}

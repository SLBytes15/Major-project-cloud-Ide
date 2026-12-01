import express, { type NextFunction, type Request, type Response } from "express";
import { ExecuteCodeRequestSchema, HealthResponseSchema } from "@cloud-ide/shared";
import type { ExecutionConfig } from "./config.js";
import { UnsafePathError } from "./path-safety.js";
import { runSandboxedExecution, type DockerClient } from "./sandbox-runner.js";

export function createExecutionApp(docker: DockerClient, config: ExecutionConfig): express.Express {
  const app = express();
  app.use(express.json({ limit: "64kb" }));

  app.get("/health/live", (_req: Request, res: Response) => {
    const payload = HealthResponseSchema.parse({
      status: "ok",
      service: "execution-service"
    });
    res.json(payload);
  });

  app.post("/internal/execute", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (config.internalToken) {
        const token = req.header("x-internal-token");
        if (token !== config.internalToken) {
          res.status(401).json({
            error: {
              code: "UNAUTHORIZED",
              message: "Invalid or missing internal execution token"
            }
          });
          return;
        }
      }

      const parsed = ExecuteCodeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid execution request payload"
          }
        });
        return;
      }

      const result = await runSandboxedExecution(docker, config, parsed.data);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof UnsafePathError) {
      res.status(400).json({
        error: {
          code: error.code,
          message: error.message
        }
      });
      return;
    }

    res.status(500).json({
      error: {
        code: "EXECUTION_FAILED",
        message: "Sandbox execution failed"
      }
    });
  });

  return app;
}

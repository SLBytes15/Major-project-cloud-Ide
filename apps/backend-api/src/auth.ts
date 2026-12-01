import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";

declare global {
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

export function requireJwtUser(jwtSecret: string): RequestHandler {
  if (jwtSecret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters");
  }

  return (request, response, next) => {
    const authorization = request.get("authorization");
    const match = authorization?.match(/^Bearer ([A-Za-z0-9._~-]+)$/);
    const token = match?.[1];
    if (!token) {
      response.status(401).json({
        error: { code: "UNAUTHENTICATED", message: "A bearer token is required" }
      });
      return;
    }

    try {
      const payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
      if (
        typeof payload === "string" ||
        typeof payload.sub !== "string" ||
        payload.sub.length === 0 ||
        typeof payload.exp !== "number"
      ) {
        response.status(401).json({
          error: { code: "INVALID_TOKEN", message: "The bearer token is invalid" }
        });
        return;
      }

      request.userId = payload.sub;
      next();
    } catch {
      response.status(401).json({
        error: { code: "INVALID_TOKEN", message: "The bearer token is invalid or expired" }
      });
    }
  };
}

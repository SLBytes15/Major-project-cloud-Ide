import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if (error instanceof ApiError) {
    response.status(error.status).json({
      error: { code: error.code, message: error.message }
    });
    return;
  }

  if (error instanceof ZodError) {
    response.status(400).json({
      error: { code: "INVALID_REQUEST", message: "Request validation failed" }
    });
    return;
  }

  if (isBodyParserError(error, "entity.parse.failed")) {
    response.status(400).json({
      error: { code: "INVALID_JSON", message: "The request body is not valid JSON" }
    });
    return;
  }

  if (isBodyParserError(error, "entity.too.large")) {
    response.status(413).json({
      error: { code: "PAYLOAD_TOO_LARGE", message: "The request body exceeds the allowed size" }
    });
    return;
  }

  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) {
    response.status(400).json({
      error: { code: "INVALID_REQUEST", message: "The request does not match the data model" }
    });
    return;
  }

  if (isMongoDuplicateKeyError(error)) {
    response.status(409).json({
      error: { code: "ALREADY_EXISTS", message: "A file or workspace with that name already exists" }
    });
    return;
  }

  if (isFilesystemError(error, "ENOENT") || isFilesystemError(error, "ENOTDIR")) {
    response.status(404).json({
      error: { code: "NOT_FOUND", message: "The requested filesystem entry was not found" }
    });
    return;
  }

  if (isFilesystemError(error, "EEXIST")) {
    response.status(409).json({
      error: { code: "ALREADY_EXISTS", message: "The filesystem entry already exists" }
    });
    return;
  }

  if (isFilesystemError(error, "ELOOP")) {
    response.status(403).json({
      error: { code: "UNSAFE_PATH", message: "Symbolic links are not allowed in workspace paths" }
    });
    return;
  }

  console.error("Unhandled API error", error);
  response.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" }
  });
};

function isMongoDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function isFilesystemError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function isBodyParserError(error: unknown, type: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    (error as { type?: unknown }).type === type
  );
}

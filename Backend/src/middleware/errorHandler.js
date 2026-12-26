import { ZodError } from "zod";
import { env } from "../config/env.js";
import { isDuplicateKeyError } from "../db/mongo.js";
import { AppError } from "../lib/errors.js";

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.path}`,
    code: "NOT_FOUND",
  });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Validation failed",
      code: "VALIDATION_ERROR",
      details: err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  if (isDuplicateKeyError(err)) {
    res.status(409).json({
      error: "Resource already exists",
      code: "CONFLICT",
    });
    return;
  }

  if (err instanceof SyntaxError && err.status === 400) {
    res.status(400).json({
      error: "Invalid JSON payload",
      code: "INVALID_JSON",
    });
    return;
  }

  console.error("[error]", err);
  res.status(500).json({
    error:
      env.NODE_ENV === "production"
        ? "Internal server error"
        : err instanceof Error
          ? err.message
          : "Internal server error",
    code: "INTERNAL_ERROR",
  });
}

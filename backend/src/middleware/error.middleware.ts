import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

interface DatabaseLikeError extends Error {
  code?: string;
  status?: number;
  type?: string;
}

const PG_ERROR_STATUS_MAP: Record<string, { statusCode: number; message: string }> = {
  "23505": { statusCode: 409, message: "A record with that value already exists" },
  "23503": { statusCode: 400, message: "Referenced record does not exist" },
  "23502": { statusCode: 400, message: "A required field is missing" },
  "22P02": { statusCode: 400, message: "Invalid input identifier or format" },
  "42501": { statusCode: 403, message: "Insufficient permissions for this operation" },
  "57P01": { statusCode: 503, message: "Database service is temporarily unavailable" },
  ECONNREFUSED: { statusCode: 503, message: "Database service is temporarily unavailable" },
  ENOTFOUND: { statusCode: 503, message: "Database service is temporarily unavailable" },
  ETIMEDOUT: { statusCode: 503, message: "Database request timed out" },
};

function normalizeError(err: unknown): ApiError {
  if (err instanceof ApiError) {
    return err;
  }

  const candidate = err as DatabaseLikeError | undefined;

  if (candidate?.type === "entity.parse.failed" || candidate?.status === 400) {
    return ApiError.badRequest("Invalid JSON request payload");
  }

  if (candidate?.type === "entity.too.large" || candidate?.status === 413) {
    return new ApiError(413, "Request payload exceeds the allowed size limit");
  }

  if (candidate?.code && PG_ERROR_STATUS_MAP[candidate.code]) {
    const mapped = PG_ERROR_STATUS_MAP[candidate.code];
    return new ApiError(mapped.statusCode, mapped.message, { code: candidate.code });
  }

  if (candidate?.name === "JsonWebTokenError" || candidate?.name === "TokenExpiredError") {
    return ApiError.unauthorized("Invalid or expired authentication token");
  }

  return new ApiError(500, "An unexpected error occurred", { isOperational: false });
}

/**
 * Centralized Express error handler returning uniform JSON error payloads.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const apiError = normalizeError(err);
  const path = req.originalUrl.split("?")[0];

  if (!apiError.isOperational || apiError.statusCode >= 500) {
    const rawMessage = err instanceof Error ? err.message : "Unknown error";
    console.error(
      JSON.stringify({
        level: "error",
        timestamp: new Date().toISOString(),
        method: req.method,
        path,
        statusCode: apiError.statusCode,
        message: rawMessage,
        ...(env.isProduction || !(err instanceof Error) ? {} : { stack: err.stack }),
      })
    );
  }

  const payload: {
    success: false;
    message: string;
    statusCode: number;
    details?: unknown;
  } = {
    success: false,
    message: apiError.message,
    statusCode: apiError.statusCode,
  };

  if (apiError.details !== undefined) {
    payload.details = apiError.details;
  }

  res.status(apiError.statusCode).json(payload);
}

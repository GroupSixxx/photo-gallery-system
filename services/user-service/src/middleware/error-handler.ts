import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger';
import { AppError, Errors } from '../utils/errors';

/** Detect malformed JSON produced by express.json(). */
function isBodyParserSyntaxError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  );
}

/** Detect oversized request bodies produced by express.json(). */
function isPayloadTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (('type' in error && (error as { type?: unknown }).type === 'entity.too.large') ||
      ('status' in error && (error as { status?: unknown }).status === 413))
  );
}

function sendError(res: Response, error: AppError, requestId: string | undefined): void {
  res.status(error.statusCode).json({
    error: {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
      requestId: requestId ?? null,
    },
  });
}

/** 404 for unknown routes, funneled through the centralized error handler. */
export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
}

/**
 * Central error handler.
 *
 * - Known AppErrors are returned with their stable machine-readable code.
 * - Malformed JSON bodies return a 400 validation error.
 * - Oversized bodies return 413 PAYLOAD_TOO_LARGE using the standard envelope.
 * - Anything else is logged internally and returned as a generic 500 without
 *   exposing stack traces, database errors or connection details, even in
 *   development.
 */
export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    if (error.statusCode >= 500) {
      logger.error('Request failed', {
        requestId: req.requestId,
        code: error.code,
        statusCode: error.statusCode,
        reason: error.message,
      });
    }
    sendError(res, error, req.requestId);
    return;
  }

  if (isBodyParserSyntaxError(error)) {
    sendError(
      res,
      Errors.validation([{ field: 'body', message: 'Request body must be valid JSON.' }]),
      req.requestId,
    );
    return;
  }

  if (isPayloadTooLargeError(error)) {
    sendError(res, Errors.payloadTooLarge(), req.requestId);
    return;
  }

  logger.error('Unhandled error', {
    requestId: req.requestId,
    reason: error instanceof Error ? error.message : 'unknown',
    stack: error instanceof Error ? error.stack : undefined,
  });

  sendError(res, Errors.internal(), req.requestId);
}

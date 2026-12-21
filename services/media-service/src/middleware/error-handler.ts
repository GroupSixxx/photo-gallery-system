import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { config } from '../config';
import { logger } from '../lib/logger';
import { AppError, Errors } from '../utils/errors';

function isBodyParserSyntaxError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  );
}

function isBodyParserTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.too.large'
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

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', 'Route not found.'));
}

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

  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      sendError(res, Errors.payloadTooLarge(config.MAX_UPLOAD_BYTES), req.requestId);
      return;
    }
    sendError(res, Errors.validation([{ field: 'file', message: error.message }]), req.requestId);
    return;
  }

  if (isBodyParserTooLargeError(error)) {
    sendError(res, Errors.payloadTooLarge(16 * 1024), req.requestId);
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

  logger.error('Unhandled error', {
    requestId: req.requestId,
    reason: error instanceof Error ? error.message : 'unknown',
    stack: error instanceof Error ? error.stack : undefined,
  });

  sendError(res, Errors.internal(), req.requestId);
}

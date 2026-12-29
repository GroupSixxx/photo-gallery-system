import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger';
import { AppError, Errors } from '../utils/errors';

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
    sendError(res, error, req.requestId);
    return;
  }
  logger.error('Unhandled error', {
    requestId: req.requestId,
    reason: error instanceof Error ? error.message : 'unknown',
  });
  sendError(res, Errors.internal(), req.requestId);
}

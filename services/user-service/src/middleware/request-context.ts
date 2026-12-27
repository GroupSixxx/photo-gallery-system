import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../lib/logger';

/**
 * Attach a request id (also returned as `x-request-id`) and emit one structured
 * access log when the response finishes. Only method, path, status and timing
 * are logged — never headers, bodies or query strings, which could contain
 * credentials or personal data.
 *
 * A fresh UUID is generated for every request; trusted gateway propagation is
 * unresolved decision D-03 and matches the current Auth Service behavior.
 */
export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    logger.info('HTTP request', {
      requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    });
  });

  next();
}

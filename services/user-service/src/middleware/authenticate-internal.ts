import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { AppError, Errors } from '../utils/errors';

/**
 * Authenticate system-initiated internal callers (D-16 v1 local baseline).
 * Never accepts user JWTs or spoofed X-User-Id headers. Fails closed with 503
 * when INTERNAL_SERVICE_TOKEN is not configured.
 */
export function authenticateInternalService(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const expectedToken = config.INTERNAL_SERVICE_TOKEN;
  if (!expectedToken) {
    next(
      new AppError(
        503,
        'SERVICE_UNAVAILABLE',
        'Internal service authentication is not configured.',
      ),
    );
    return;
  }

  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(Errors.unauthenticated());
    return;
  }

  const provided = Buffer.from(header.slice('Bearer '.length).trim(), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    next(new AppError(403, 'FORBIDDEN', 'Invalid internal service credential.'));
    return;
  }

  next();
}

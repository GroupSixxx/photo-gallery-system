import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { Errors } from '../utils/errors';

/**
 * Authenticate internal Worker -> Media Service processing callbacks (D-16 v1 local baseline).
 * Never accepts user JWTs or X-User-Id headers; uses constant-time token comparison.
 */
export function authenticateInternalWorker(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(Errors.unauthenticated('Internal service authentication is required.'));
    return;
  }

  const provided = Buffer.from(header.slice('Bearer '.length).trim(), 'utf8');
  const expected = Buffer.from(config.INTERNAL_CALLBACK_TOKEN, 'utf8');

  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    next(Errors.forbidden('Invalid internal service credential.'));
    return;
  }

  req.serviceCaller = 'image-processing-worker';
  next();
}

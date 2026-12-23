import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../utils/errors';
import { verifyAccessToken } from '../utils/jwt';

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    next(Errors.unauthenticated());
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    next(Errors.unauthenticated());
    return;
  }

  try {
    req.auth = verifyAccessToken(token);
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Optional authentication for endpoints that also accept public share tokens (D-07).
 * Rejects malformed/expired Bearer tokens when supplied, but lets anonymous callers
 * continue with `req.auth === undefined` so Sharing access checks can evaluate `shareToken`.
 */
export function optionalAuthenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header) {
    next();
    return;
  }
  if (!header.startsWith('Bearer ')) {
    next(Errors.unauthenticated());
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    next(Errors.unauthenticated());
    return;
  }
  try {
    req.auth = verifyAccessToken(token);
    next();
  } catch (error) {
    next(error);
  }
}

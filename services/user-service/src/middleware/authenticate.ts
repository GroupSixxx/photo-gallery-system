import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../utils/errors';
import { verifyAccessToken } from '../utils/jwt';

/**
 * Require a valid `Authorization: Bearer <access-token>` header.
 * On success attaches `req.auth` ({ sub, sid, email, typ }) derived only from
 * the verified token. Client-supplied identity headers or body fields are
 * never consulted.
 */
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

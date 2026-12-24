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

/**
 * Attach `req.auth` when a Bearer token is present; otherwise continue anonymously.
 * Routes using this middleware must explicitly authorize via ownership or a
 * verified share token before returning non-public data.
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

/** Extract the raw bearer token from a verified request (never logs it). */
export function getBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    throw Errors.unauthenticated();
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    throw Errors.unauthenticated();
  }
  return token;
}

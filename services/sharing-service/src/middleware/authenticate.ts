import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../utils/errors';
import { verifyAccessToken } from '../utils/jwt';

/**
 * Require a valid `Authorization: Bearer <access-token>` header.
 * Derives `req.auth` strictly from verified JWT claims; never trusts
 * `X-User-Id` or body-supplied user/owner IDs.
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
 * Optional authentication for endpoints supporting both authenticated users
 * and anonymous share tokens (e.g. `POST /api/v1/sharing/access-checks`).
 * If `Authorization` is omitted, proceeds with `req.auth = undefined`; if
 * provided, strictly verifies the Bearer token and rejects invalid/expired
 * credentials with `401`.
 */
export function optionalAuthenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header === undefined) {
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

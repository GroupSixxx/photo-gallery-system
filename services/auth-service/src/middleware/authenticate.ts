import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../utils/errors';
import { verifyAccessToken, type UserRole } from '../utils/jwt';

/**
 * Require a valid `Authorization: Bearer <access-token>` header.
 * On success attaches `req.auth` ({ sub, sid, email, role, typ }).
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

/** Require a specific role on the authenticated access token. */
export function requireRole(role: UserRole) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(Errors.unauthenticated());
      return;
    }
    if (req.auth.role !== role) {
      next(Errors.forbidden());
      return;
    }
    next();
  };
}

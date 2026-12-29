import type { NextFunction, Request, Response } from 'express';
import { Errors } from '../utils/errors';
import { verifyAccessToken, type UserRole } from '../utils/jwt';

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

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(Errors.unauthenticated());
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      next(Errors.forbidden());
      return;
    }
    next();
  };
}

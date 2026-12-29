import jwt, { type JwtPayload, TokenExpiredError } from 'jsonwebtoken';
import { config } from '../config';
import { Errors } from './errors';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  email: string;
  typ: 'access';
}

export function verifyAccessToken(token: string): AccessTokenClaims {
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
  } catch (error) {
    if (error instanceof TokenExpiredError) {
      throw Errors.tokenExpired();
    }
    throw Errors.unauthenticated();
  }

  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.sid !== 'string' ||
    typeof decoded.email !== 'string' ||
    (decoded as { typ?: unknown }).typ !== 'access'
  ) {
    throw Errors.unauthenticated();
  }

  return { sub: decoded.sub, sid: decoded.sid, email: decoded.email, typ: 'access' };
}

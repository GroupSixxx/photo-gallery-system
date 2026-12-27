import jwt, { type JwtPayload, TokenExpiredError } from 'jsonwebtoken';
import { config } from '../config';
import { AppError, Errors } from './errors';
import { isUuid } from './uuid';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  email: string;
  typ: 'access';
}

interface DecodedAccessToken extends JwtPayload {
  sub: string;
  sid: string;
  email: string;
  typ: 'access';
  iat: number;
  exp: number;
  jti: string;
}

function isAudienceMatch(audience: unknown, expected: string): boolean {
  if (typeof audience === 'string') {
    return audience === expected;
  }
  if (Array.isArray(audience)) {
    return audience.includes(expected);
  }
  return false;
}

function hasRequiredClaims(decoded: string | JwtPayload): decoded is DecodedAccessToken {
  if (typeof decoded !== 'object' || decoded === null) {
    return false;
  }

  return (
    typeof decoded.sub === 'string' &&
    isUuid(decoded.sub) &&
    typeof decoded.sid === 'string' &&
    isUuid(decoded.sid) &&
    typeof decoded.email === 'string' &&
    decoded.email.length > 0 &&
    (decoded as { typ?: unknown }).typ === 'access' &&
    decoded.iss === config.JWT_ISSUER &&
    isAudienceMatch(decoded.aud, config.JWT_AUDIENCE) &&
    typeof decoded.iat === 'number' &&
    typeof decoded.exp === 'number' &&
    typeof decoded.jti === 'string' &&
    decoded.jti.length > 0
  );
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
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired.');
    }
    throw Errors.unauthenticated();
  }

  if (!hasRequiredClaims(decoded)) {
    throw Errors.unauthenticated();
  }

  return {
    sub: decoded.sub.toLowerCase(),
    sid: decoded.sid.toLowerCase(),
    email: decoded.email,
    typ: 'access',
  };
}

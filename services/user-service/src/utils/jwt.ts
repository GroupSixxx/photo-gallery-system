import jwt, { type JwtPayload, TokenExpiredError } from 'jsonwebtoken';
import { config } from '../config';
import { AppError, Errors } from './errors';
import { isUuid } from './uuid';

/**
 * Access-token verification for the User/Profile Service.
 *
 * Tokens are issued by the Authentication Service only. User Service never
 * signs tokens. Under the current HS256 shared-secret architecture both
 * services read `JWT_SECRET`; any verifier can therefore mint tokens. The
 * asymmetric key migration is tracked as unresolved decision D-22.
 */

export interface AccessTokenClaims {
  /** User id (Auth Service `users.id`). */
  sub: string;
  /** Session id (Auth Service `auth_sessions.id`). */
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

/**
 * Verify an access token's signature, pinned HS256 algorithm, issuer,
 * audience, expiry, token type, and required claims. Throws a 401 AppError for
 * any invalid token; expired tokens keep a distinct code so clients know to
 * refresh instead of re-authenticating.
 */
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
    sub: decoded.sub,
    sid: decoded.sid,
    email: decoded.email,
    typ: 'access',
  };
}

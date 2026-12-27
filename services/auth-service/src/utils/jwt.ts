import { randomUUID } from 'node:crypto';
import jwt, { type JwtPayload, TokenExpiredError } from 'jsonwebtoken';
import { config } from '../config';
import { AppError, Errors } from './errors';

/**
 * Access-token creation and verification.
 *
 * Access tokens are short-lived JWTs signed with HS256. The payload only holds
 * identifiers needed for authorization (`sub`, session id `sid`) and the
 * email, never secrets or password material. Refresh tokens are NOT JWTs:
 * they are opaque random tokens whose hashes live in the database.
 */

export type UserRole = 'USER' | 'ADMIN';

export interface AccessTokenClaims {
  /** User id. */
  sub: string;
  /** Session id (AuthSession.id) so logout can revoke the exact session. */
  sid: string;
  email: string;
  role: UserRole;
  typ: 'access';
}

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
  expiresInSeconds: number;
}

export function signAccessToken(input: {
  userId: string;
  sessionId: string;
  email: string;
  role?: UserRole;
}): SignedAccessToken {
  const role: UserRole = input.role === 'ADMIN' ? 'ADMIN' : 'USER';
  const token = jwt.sign(
    {
      sub: input.userId,
      sid: input.sessionId,
      email: input.email,
      role,
      typ: 'access',
    },
    config.JWT_SECRET,
    {
      algorithm: 'HS256',
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
      expiresIn: config.ACCESS_TOKEN_TTL_SECONDS,
      jwtid: randomUUID(),
    },
  );

  // Read the expiry back from the signed token so the response matches the
  // exact `exp` claim (avoids a sub-second drift from a second Date.now()).
  const decoded = jwt.decode(token) as JwtPayload | null;
  const expiresAt = new Date(((decoded?.exp ?? Math.floor(Date.now() / 1000)) as number) * 1000);

  return {
    token,
    expiresAt,
    expiresInSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
  };
}

/**
 * Verify an access token's signature, issuer, audience and expiry.
 * Throws a 401 AppError for any invalid token; expired tokens keep a distinct
 * code so clients know to refresh instead of re-authenticating.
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

  const rawRole = (decoded as { role?: unknown }).role;
  const role: UserRole = rawRole === 'ADMIN' ? 'ADMIN' : 'USER';
  return {
    sub: decoded.sub,
    sid: decoded.sid,
    email: decoded.email,
    role,
    typ: 'access',
  };
}

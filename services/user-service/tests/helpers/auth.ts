import jwt from 'jsonwebtoken';
import { config } from '../../src/config';

export const TEST_USER_ID = '11111111-1111-4111-8111-111111111111';
export const TEST_OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
export const TEST_SESSION_ID = '22222222-2222-4222-8222-222222222222';
export const TEST_EMAIL = 'alice@example.com';

export interface SignTokenOptions {
  sub?: string;
  sid?: string;
  email?: string;
  typ?: string;
  issuer?: string;
  audience?: string;
  secret?: string;
  algorithm?: jwt.Algorithm;
  expiresIn?: number | string;
  omit?: string[];
  omitJti?: boolean;
  extra?: Record<string, unknown>;
}

/**
 * Sign a test access token using the same claim shape as the Auth Service so
 * User Service JWT verification is exercised end-to-end over HTTP.
 */
export function signTestAccessToken(options: SignTokenOptions = {}): string {
  const payload: Record<string, unknown> = {
    sub: options.sub ?? TEST_USER_ID,
    sid: options.sid ?? TEST_SESSION_ID,
    email: options.email ?? TEST_EMAIL,
    typ: options.typ ?? 'access',
    ...options.extra,
  };

  for (const claim of options.omit ?? []) {
    delete payload[claim];
  }

  return jwt.sign(payload, options.secret ?? config.JWT_SECRET, {
    algorithm: options.algorithm ?? 'HS256',
    issuer: options.issuer ?? config.JWT_ISSUER,
    audience: options.audience ?? config.JWT_AUDIENCE,
    expiresIn: (options.expiresIn ?? 300) as jwt.SignOptions['expiresIn'],
    ...(options.omitJti ? {} : { jwtid: 'jti-test-0001' }),
  });
}

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

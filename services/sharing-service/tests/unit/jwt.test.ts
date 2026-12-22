import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/errors';
import { verifyAccessToken } from '../../src/utils/jwt';
import {
  signExpiredTestAccessToken,
  signTestAccessToken,
} from '../helpers/auth';

describe('JWT verification', () => {
  it('verifies a valid HS256 access token and extracts claims', () => {
    const sub = randomUUID();
    const sid = randomUUID();
    const token = signTestAccessToken({ sub, sid, email: 'user@example.com' });

    const claims = verifyAccessToken(token);
    expect(claims).toEqual({
      sub,
      sid,
      email: 'user@example.com',
      typ: 'access',
    });
  });

  it('rejects expired tokens with 401 TOKEN_EXPIRED', () => {
    const token = signExpiredTestAccessToken();
    try {
      verifyAccessToken(token);
      expect.fail('Expected expired token to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(401);
      expect((error as AppError).code).toBe('TOKEN_EXPIRED');
    }
  });

  it.each([
    ['wrong secret', { secret: 'another-test-secret-with-at-least-32-chars' }],
    ['wrong algorithm', { algorithm: 'HS384' as const }],
    ['wrong issuer', { iss: 'other-issuer' }],
    ['wrong audience', { aud: 'other-audience' }],
    ['wrong typ', { typ: 'refresh' }],
    ['missing jti', { jti: null }],
    ['non-UUID sub', { sub: 'not-a-uuid' }],
    ['non-UUID sid', { sid: 'not-a-uuid' }],
  ])('rejects token with %s as UNAUTHENTICATED', (_label, options) => {
    const token = signTestAccessToken(options);
    expect(() => verifyAccessToken(token)).toThrowError(AppError);
    try {
      verifyAccessToken(token);
    } catch (error) {
      expect((error as AppError).statusCode).toBe(401);
      expect((error as AppError).code).toBe('UNAUTHENTICATED');
    }
  });
});

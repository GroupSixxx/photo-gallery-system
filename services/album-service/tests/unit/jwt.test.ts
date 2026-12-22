import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/errors';
import { verifyAccessToken } from '../../src/utils/jwt';
import { signTestAccessToken, TEST_SESSION_ID, TEST_USER_ID } from '../helpers/auth';

function expectAuthError(fn: () => unknown, code: 'UNAUTHENTICATED' | 'TOKEN_EXPIRED'): void {
  let thrown: unknown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(AppError);
  const appError = thrown as AppError;
  expect(appError.statusCode).toBe(401);
  expect(appError.code).toBe(code);
}

describe('Album Service access token verification', () => {
  it('accepts a valid Auth-shaped HS256 access token and returns only identity claims', () => {
    const token = signTestAccessToken();
    const claims = verifyAccessToken(token);

    expect(claims).toEqual({
      sub: TEST_USER_ID,
      sid: TEST_SESSION_ID,
      email: 'alice@example.com',
      typ: 'access',
    });
  });

  it('supports audience arrays containing the configured audience', () => {
    const token = signTestAccessToken({ audience: ['other', 'photo-gallery-api'] as unknown as string });
    const claims = verifyAccessToken(token);
    expect(claims.sub).toBe(TEST_USER_ID);
  });

  it('rejects expired tokens with TOKEN_EXPIRED', () => {
    const token = signTestAccessToken({ expiresIn: -10 });
    expectAuthError(() => verifyAccessToken(token), 'TOKEN_EXPIRED');
  });

  it('rejects wrong secret, issuer, audience, type, and missing/non-UUID claims', () => {
    const cases: string[] = [
      signTestAccessToken({ secret: 'b'.repeat(64) }),
      signTestAccessToken({ issuer: 'wrong-issuer' }),
      signTestAccessToken({ audience: 'wrong-audience' }),
      signTestAccessToken({ typ: 'refresh' }),
      signTestAccessToken({ sub: 'not-a-uuid' }),
      signTestAccessToken({ sid: 'not-a-uuid' }),
      signTestAccessToken({ email: '' }),
      signTestAccessToken({ omit: ['sub'] }),
      signTestAccessToken({ omit: ['sid'] }),
      signTestAccessToken({ omit: ['email'] }),
      signTestAccessToken({ omit: ['typ'] }),
      signTestAccessToken({ omitJti: true }),
      'not.a.jwt',
      '',
    ];

    for (const token of cases) {
      expectAuthError(() => verifyAccessToken(token), 'UNAUTHENTICATED');
    }
  });

  it('pins the accepted algorithm to HS256', () => {
    const token = signTestAccessToken({ algorithm: 'HS512' });
    expectAuthError(() => verifyAccessToken(token), 'UNAUTHENTICATED');
  });
});

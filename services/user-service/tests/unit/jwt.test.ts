import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { AppError } from '../../src/utils/errors';
import { verifyAccessToken } from '../../src/utils/jwt';
import { isUuid } from '../../src/utils/uuid';
import { TEST_EMAIL, TEST_SESSION_ID, TEST_USER_ID, signTestAccessToken } from '../helpers/auth';

function expectAuthError(fn: () => unknown, code: string, statusCode: number): void {
  try {
    fn();
    throw new Error('Expected function to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    expect((error as AppError).statusCode).toBe(statusCode);
  }
}

describe('User Service access-token verification', () => {
  it('verifies a HS256 token with the Auth Service claim shape', () => {
    const token = signTestAccessToken();
    expect(verifyAccessToken(token)).toEqual({
      sub: TEST_USER_ID,
      sid: TEST_SESSION_ID,
      email: TEST_EMAIL,
      typ: 'access',
    });
  });

  it('accepts an array audience containing the expected audience', () => {
    const token = jwt.sign(
      {
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        email: TEST_EMAIL,
        typ: 'access',
      },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: ['other-api', config.JWT_AUDIENCE],
        expiresIn: 60,
        jwtid: 'jti-array-audience',
      },
    );

    expect(verifyAccessToken(token).sub).toBe(TEST_USER_ID);
  });

  it('rejects tampered signatures and tokens signed with another secret', () => {
    const token = signTestAccessToken();
    const [header, payload] = token.split('.');
    expectAuthError(
      () => verifyAccessToken(`${header}.${payload}.invalidsignature`),
      'UNAUTHENTICATED',
      401,
    );
    expectAuthError(
      () => verifyAccessToken(signTestAccessToken({ secret: 'another-secret-long-enough-1234567890' })),
      'UNAUTHENTICATED',
      401,
    );
  });

  it('pins HS256 and rejects other algorithms signed with the same secret', () => {
    const hs384 = signTestAccessToken({ algorithm: 'HS384' });
    expectAuthError(() => verifyAccessToken(hs384), 'UNAUTHENTICATED', 401);

    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: TEST_USER_ID,
        sid: TEST_SESSION_ID,
        email: TEST_EMAIL,
        typ: 'access',
        iss: config.JWT_ISSUER,
        aud: config.JWT_AUDIENCE,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 300,
        jti: 'jti-none',
      }),
    ).toString('base64url');
    expectAuthError(() => verifyAccessToken(`${noneHeader}.${payload}.`), 'UNAUTHENTICATED', 401);
  });

  it('rejects wrong issuer and wrong audience', () => {
    expectAuthError(
      () => verifyAccessToken(signTestAccessToken({ issuer: 'someone-else' })),
      'UNAUTHENTICATED',
      401,
    );
    expectAuthError(
      () => verifyAccessToken(signTestAccessToken({ audience: 'another-api' })),
      'UNAUTHENTICATED',
      401,
    );
  });

  it('returns TOKEN_EXPIRED only for a valid but expired token', () => {
    const expired = signTestAccessToken({ expiresIn: -10 });
    expectAuthError(() => verifyAccessToken(expired), 'TOKEN_EXPIRED', 401);
  });

  it('rejects wrong typ, malformed/empty tokens, and missing required claims', () => {
    expectAuthError(() => verifyAccessToken(signTestAccessToken({ typ: 'refresh' })), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken('not-a-jwt'), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken(''), 'UNAUTHENTICATED', 401);

    for (const claim of ['sub', 'sid', 'email']) {
      expectAuthError(
        () => verifyAccessToken(signTestAccessToken({ omit: [claim] })),
        'UNAUTHENTICATED',
        401,
      );
    }
    expectAuthError(
      () => verifyAccessToken(signTestAccessToken({ omitJti: true })),
      'UNAUTHENTICATED',
      401,
    );
    expectAuthError(
      () => verifyAccessToken(signTestAccessToken({ email: '' })),
      'UNAUTHENTICATED',
      401,
    );

    const noIat = jwt.sign(
      { sub: TEST_USER_ID, sid: TEST_SESSION_ID, email: TEST_EMAIL, typ: 'access' },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: 60,
        jwtid: 'jti-no-iat',
        noTimestamp: true,
      },
    );
    expectAuthError(() => verifyAccessToken(noIat), 'UNAUTHENTICATED', 401);

    const noExp = jwt.sign(
      { sub: TEST_USER_ID, sid: TEST_SESSION_ID, email: TEST_EMAIL, typ: 'access' },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        jwtid: 'jti-no-exp',
      },
    );
    expectAuthError(() => verifyAccessToken(noExp), 'UNAUTHENTICATED', 401);
  });

  it('rejects non-UUID sub and sid claims', () => {
    expectAuthError(() => verifyAccessToken(signTestAccessToken({ sub: 'not-a-uuid' })), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken(signTestAccessToken({ sid: 'not-a-uuid' })), 'UNAUTHENTICATED', 401);
  });

  it('isUuid accepts canonical UUIDs and rejects other strings', () => {
    expect(isUuid(TEST_USER_ID)).toBe(true);
    expect(isUuid('11111111-1111-4111-8111-11111111111')).toBe(false);
    expect(isUuid('11111111-1111-4111-8111-11111111111g')).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(123)).toBe(false);
  });
});

import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { AppError } from '../../src/utils/errors';
import { signAccessToken, verifyAccessToken } from '../../src/utils/jwt';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';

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

describe('access tokens', () => {
  it('signs a token whose claims verify correctly', () => {
    const signed = signAccessToken({ userId: USER_ID, sessionId: SESSION_ID, email: 'alice@example.com' });

    expect(signed.token.split('.')).toHaveLength(3);
    expect(signed.expiresInSeconds).toBe(config.ACCESS_TOKEN_TTL_SECONDS);
    expect(signed.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const claims = verifyAccessToken(signed.token);
    expect(claims).toEqual({
      sub: USER_ID,
      sid: SESSION_ID,
      email: 'alice@example.com',
      typ: 'access',
    });
  });

  it('does not include sensitive fields in the payload', () => {
    const signed = signAccessToken({ userId: USER_ID, sessionId: SESSION_ID, email: 'alice@example.com' });
    const decoded = jwt.decode(signed.token) as Record<string, unknown>;

    expect(decoded.iss).toBe(config.JWT_ISSUER);
    expect(decoded.aud).toBe(config.JWT_AUDIENCE);
    expect(decoded.password).toBeUndefined();
    expect(decoded.passwordHash).toBeUndefined();
    expect(decoded.refreshToken).toBeUndefined();
  });

  it('rejects a tampered signature', () => {
    const signed = signAccessToken({ userId: USER_ID, sessionId: SESSION_ID, email: 'alice@example.com' });
    const parts = signed.token.split('.');
    const tampered = `${parts[0]}.${parts[1]}.invalidsignature`;

    expectAuthError(() => verifyAccessToken(tampered), 'UNAUTHENTICATED', 401);
  });

  it('rejects a token signed with a different secret', () => {
    const foreign = jwt.sign(
      { sub: USER_ID, sid: SESSION_ID, email: 'alice@example.com', typ: 'access' },
      'a-different-secret-that-is-long-enough-123456',
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: 60,
      },
    );

    expectAuthError(() => verifyAccessToken(foreign), 'UNAUTHENTICATED', 401);
  });

  it('rejects a token with the wrong issuer or audience', () => {
    const wrongIssuer = jwt.sign(
      { sub: USER_ID, sid: SESSION_ID, email: 'alice@example.com', typ: 'access' },
      config.JWT_SECRET,
      { algorithm: 'HS256', issuer: 'someone-else', audience: config.JWT_AUDIENCE, expiresIn: 60 },
    );
    const wrongAudience = jwt.sign(
      { sub: USER_ID, sid: SESSION_ID, email: 'alice@example.com', typ: 'access' },
      config.JWT_SECRET,
      { algorithm: 'HS256', issuer: config.JWT_ISSUER, audience: 'another-api', expiresIn: 60 },
    );

    expectAuthError(() => verifyAccessToken(wrongIssuer), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken(wrongAudience), 'UNAUTHENTICATED', 401);
  });

  it('rejects an expired token with TOKEN_EXPIRED', () => {
    const expired = jwt.sign(
      { sub: USER_ID, sid: SESSION_ID, email: 'alice@example.com', typ: 'access' },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: -10,
      },
    );

    expectAuthError(() => verifyAccessToken(expired), 'TOKEN_EXPIRED', 401);
  });

  it('rejects malformed tokens and tokens with the wrong typ claim', () => {
    const wrongType = jwt.sign(
      { sub: USER_ID, sid: SESSION_ID, email: 'alice@example.com', typ: 'refresh' },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: 60,
      },
    );

    expectAuthError(() => verifyAccessToken('not-a-jwt'), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken(''), 'UNAUTHENTICATED', 401);
    expectAuthError(() => verifyAccessToken(wrongType), 'UNAUTHENTICATED', 401);
  });
});

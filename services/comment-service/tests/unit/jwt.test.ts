import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyAccessToken } from '../../src/utils/jwt';
import { signExpiredTestAccessToken, signTestAccessToken } from '../helpers/auth';

describe('verifyAccessToken', () => {
  it('accepts a valid HS256 token and returns verified claims', () => {
    const sub = randomUUID();
    const sid = randomUUID();
    const token = signTestAccessToken({ sub, sid, email: 'user@example.com' });

    expect(verifyAccessToken(token)).toEqual({
      sub,
      sid,
      email: 'user@example.com',
      typ: 'access',
    });
  });

  it('rejects expired tokens with TOKEN_EXPIRED', () => {
    const token = signExpiredTestAccessToken();
    expect(() => verifyAccessToken(token)).toThrow(/expired/);
  });

  it('rejects wrong algorithm, wrong secret, wrong issuer/audience, and wrong typ', () => {
    expect(() =>
      verifyAccessToken(signTestAccessToken({ algorithm: 'HS384' })),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(
        signTestAccessToken({ secret: 'different_secret_at_least_32_characters_long' }),
      ),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(signTestAccessToken({ iss: 'wrong-issuer' })),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(signTestAccessToken({ aud: 'wrong-audience' })),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(signTestAccessToken({ typ: 'refresh' })),
    ).toThrow(/Authentication is required/);
  });

  it('rejects non-UUID sub/sid claims and missing jti', () => {
    expect(() =>
      verifyAccessToken(signTestAccessToken({ sub: 'not-a-uuid' })),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(signTestAccessToken({ sid: 'not-a-uuid' })),
    ).toThrow(/Authentication is required/);

    expect(() =>
      verifyAccessToken(signTestAccessToken({ jti: null })),
    ).toThrow(/Authentication is required/);
  });
});

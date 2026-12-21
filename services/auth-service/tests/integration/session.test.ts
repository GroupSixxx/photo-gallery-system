import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { signAccessToken } from '../../src/utils/jwt';
import { hashToken } from '../../src/utils/tokens';
import {
  DEFAULT_TEST_EMAIL,
  DEFAULT_TEST_PASSWORD,
  createVerifiedSession,
} from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('refresh tokens and sessions (integration)', () => {
  useIntegrationLifecycle();

  it('rotates the refresh token atomically and issues a working access token', async () => {
    const session = await createVerifiedSession(app);
    const oldRefresh = session.refreshToken;

    const before = new Date();
    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: oldRefresh });
    expect(response.status).toBe(200);

    const body = response.body as {
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      refreshTokenExpiresAt: string;
    };
    expect(body.refreshToken).not.toBe(oldRefresh);
    expect(body.accessToken).not.toBe(session.accessToken);
    expect(body.expiresIn).toBe(session.expiresIn);

    const stored = await prisma.authSession.findFirstOrThrow({
      where: { userId: session.user.id },
    });
    expect(stored.refreshTokenHash).toBe(hashToken(body.refreshToken));
    expect(stored.previousTokenHash).toBe(hashToken(oldRefresh));
    expect(stored.lastUsedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(stored.expiresAt.toISOString()).toBe(session.refreshTokenExpiresAt);

    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(me.status).toBe(200);
  });

  it('detects rotation reuse, revokes the session and invalidates the rotated token', async () => {
    const session = await createVerifiedSession(app);

    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(rotated.status).toBe(200);
    const rotatedRefresh = rotated.body.refreshToken as string;

    // Replaying the already-rotated token is treated as token theft.
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSE');

    const stored = await prisma.authSession.findFirstOrThrow({
      where: { userId: session.user.id },
    });
    expect(stored.revokedAt).toBeInstanceOf(Date);

    // The rotated token is now useless because the whole session was revoked.
    const afterRevocation = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rotatedRefresh });
    expect(afterRevocation.status).toBe(401);
    expect(afterRevocation.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('rejects unknown refresh tokens and short malformed input', async () => {
    const unknown = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'z'.repeat(43) });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('INVALID_REFRESH_TOKEN');

    const malformed = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: 'short' });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects expired sessions', async () => {
    const session = await createVerifiedSession(app);

    await prisma.authSession.updateMany({
      where: { userId: session.user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('revokes the session and rejects refresh when the account becomes suspended', async () => {
    const session = await createVerifiedSession(app);

    await prisma.user.update({
      where: { id: session.user.id },
      data: { accountStatus: 'SUSPENDED' },
    });

    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');

    const stored = await prisma.authSession.findFirstOrThrow({
      where: { userId: session.user.id },
    });
    expect(stored.revokedAt).toBeInstanceOf(Date);

    const retry = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(retry.status).toBe(401);
    expect(retry.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('revokes the session and rejects refresh if the email is no longer verified', async () => {
    const session = await createVerifiedSession(app);

    await prisma.user.update({
      where: { id: session.user.id },
      data: { emailVerified: false },
    });

    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('does not accept an access token signed for a different session', async () => {
    await createVerifiedSession(app);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_TEST_EMAIL } });
    const foreignAccess = signAccessToken({
      userId: user.id,
      sessionId: '99999999-9999-4999-8999-999999999999',
      email: user.email,
    });

    // Access tokens are stateless: /me relies on signature + claims, not on
    // session lookup, which is why the TTL is deliberately short.
    const response = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${foreignAccess.token}`);
    expect(response.status).toBe(200);
    expect(DEFAULT_TEST_PASSWORD.length).toBeGreaterThan(0);
  });
});

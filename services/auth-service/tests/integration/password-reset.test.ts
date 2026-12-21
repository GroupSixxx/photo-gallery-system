import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { hashToken } from '../../src/utils/tokens';
import {
  DEFAULT_TEST_EMAIL,
  DEFAULT_TEST_PASSWORD,
  createVerifiedSession,
  loginAndGetTokens,
  registerAndVerify,
} from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  clearMailpit,
  countMailpitMessages,
  extractTokenFromEmail,
  waitForEmailTo,
} from '../helpers/mailpit';

const NEW_PASSWORD = 'BrandNewPassword2';

describe('password reset (integration)', () => {
  useIntegrationLifecycle();

  it('forgot-password stores only a token hash and emails the reset link', async () => {
    await registerAndVerify(app);

    const response = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'ALICE@Example.com' });
    expect(response.status).toBe(202);
    expect(response.body.message).toMatch(/if an account exists/i);

    const email = await waitForEmailTo(DEFAULT_TEST_EMAIL);
    expect(email.Subject).toMatch(/reset/i);
    const token = extractTokenFromEmail(email);
    expect(email.Text).toContain('/reset-password?token=');

    const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_TEST_EMAIL } });
    const tokenRow = await prisma.passwordResetToken.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(tokenRow.tokenHash).toBe(hashToken(token));
    expect(tokenRow.tokenHash).not.toBe(token);
    expect(tokenRow.usedAt).toBeNull();
    expect(JSON.stringify(response.body)).not.toContain(token);
  });

  it('responds identically and sends nothing for unknown emails', async () => {
    const known = await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'unknown@example.com' });
    expect(known.status).toBe(202);

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await countMailpitMessages()).toBe(0);
    expect(known.body.message).toMatch(/if an account exists/i);
  });

  it('resets the password, revokes existing sessions and rejects the old password', async () => {
    const session = await createVerifiedSession(app);

    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));

    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: NEW_PASSWORD });
    expect(reset.status).toBe(200);
    expect(reset.body.message).toMatch(/reset/i);

    // Sessions issued before the reset must be revoked immediately.
    const activeSessionsAfterReset = await prisma.authSession.count({
      where: { userId: session.user.id, revokedAt: null },
    });
    expect(activeSessionsAfterReset).toBe(0);

    const refreshOldSession = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(refreshOldSession.status).toBe(401);
    expect(refreshOldSession.body.error.code).toBe('INVALID_REFRESH_TOKEN');

    const oldPasswordLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
    expect(oldPasswordLogin.status).toBe(401);
    expect(oldPasswordLogin.body.error.code).toBe('INVALID_CREDENTIALS');

    const newPasswordLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: DEFAULT_TEST_EMAIL, password: NEW_PASSWORD });
    expect(newPasswordLogin.status).toBe(200);

    const storedTokens = await prisma.passwordResetToken.findMany({
      where: { userId: session.user.id },
    });
    expect(storedTokens.every((row) => row.usedAt instanceof Date)).toBe(true);
  });

  it('rejects reuse of a consumed reset token', async () => {
    await registerAndVerify(app);
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));

    const first = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: NEW_PASSWORD });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'AnotherPassword3' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('TOKEN_ALREADY_USED');
  });

  it('rejects expired reset tokens and leaves the password unchanged', async () => {
    await registerAndVerify(app);
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));
    const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_TEST_EMAIL } });

    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const response = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: NEW_PASSWORD });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('TOKEN_EXPIRED');

    // Original password must still work.
    await loginAndGetTokens(app, DEFAULT_TEST_EMAIL, DEFAULT_TEST_PASSWORD);
  });

  it('rejects unknown reset tokens and weak new passwords', async () => {
    const unknown = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'a'.repeat(43), newPassword: NEW_PASSWORD });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('INVALID_TOKEN');

    const weak = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: 'a'.repeat(43), newPassword: 'weak' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('invalidates earlier reset tokens when a new one is requested', async () => {
    await registerAndVerify(app);
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const firstToken = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));

    await clearMailpit();
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const secondToken = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));
    expect(secondToken).not.toBe(firstToken);

    const firstAttempt = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: firstToken, newPassword: NEW_PASSWORD });
    expect(firstAttempt.status).toBe(400);
    expect(firstAttempt.body.error.code).toBe('INVALID_TOKEN');

    const secondAttempt = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token: secondToken, newPassword: NEW_PASSWORD });
    expect(secondAttempt.status).toBe(200);
  });
});

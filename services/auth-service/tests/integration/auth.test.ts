import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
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

describe('authentication endpoints (integration)', () => {
  useIntegrationLifecycle();

  describe('POST /api/v1/auth/register', () => {
    it('creates an unverified user, stores only hashes, and sends a verification email', async () => {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: '  Alice@Example.COM ', password: DEFAULT_TEST_PASSWORD });

      expect(response.status).toBe(201);
      expect(response.body.user).toMatchObject({
        email: 'alice@example.com',
        emailVerified: false,
        emailVerifiedAt: null,
        accountStatus: 'ACTIVE',
      });
      expect(response.body.message).toMatch(/verify/i);

      const serializedBody = JSON.stringify(response.body);
      expect(serializedBody).not.toContain(DEFAULT_TEST_PASSWORD);
      expect(response.body.user.passwordHash).toBeUndefined();
      expect(serializedBody).not.toContain('token=');

      const storedUser = await prisma.user.findUnique({ where: { email: 'alice@example.com' } });
      expect(storedUser).not.toBeNull();
      expect(storedUser?.passwordHash).not.toBe(DEFAULT_TEST_PASSWORD);
      expect(storedUser?.passwordHash.startsWith('$2')).toBe(true);
      expect(storedUser?.emailVerified).toBe(false);

      const email = await waitForEmailTo('alice@example.com');
      expect(email.Subject).toMatch(/verify/i);
      const rawToken = extractTokenFromEmail(email);

      const tokenRow = await prisma.emailVerificationToken.findFirst({
        where: { userId: storedUser!.id },
      });
      expect(tokenRow).not.toBeNull();
      expect(tokenRow?.tokenHash).toBe(hashToken(rawToken));
      expect(tokenRow?.tokenHash).not.toBe(rawToken);
      expect(tokenRow?.usedAt).toBeNull();
      expect(tokenRow!.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects duplicate registration case-insensitively', async () => {
      const first = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'alice@example.com', password: DEFAULT_TEST_PASSWORD });
      const second = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'ALICE@Example.com', password: DEFAULT_TEST_PASSWORD });

      expect(first.status).toBe(201);
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('EMAIL_ALREADY_REGISTERED');
      expect(await prisma.user.count()).toBe(1);
    });

    it('returns field-level validation errors for invalid input', async () => {
      const badEmail = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: DEFAULT_TEST_PASSWORD });
      const weakPassword = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'bob@example.com', password: 'short' });
      const extraField = await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'bob@example.com', password: DEFAULT_TEST_PASSWORD, role: 'admin' });

      for (const response of [badEmail, weakPassword, extraField]) {
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
        expect(Array.isArray(response.body.error.details)).toBe(true);
        expect(response.body.error.details.length).toBeGreaterThan(0);
      }
    });

    it('returns a validation error for malformed JSON without leaking internals', async () => {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"email": ');

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(response.body)).not.toMatch(/SyntaxError|at JSON\.parse/);
    });
  });

  describe('POST /api/v1/auth/login', () => {
    it('blocks login until the email is verified, then issues tokens', async () => {
      await request(app)
        .post('/api/v1/auth/register')
        .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });

      const unverified = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
      expect(unverified.status).toBe(403);
      expect(unverified.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      const email = await waitForEmailTo(DEFAULT_TEST_EMAIL);
      const token = extractTokenFromEmail(email);
      const verify = await request(app).post('/api/v1/auth/verify-email').send({ token });
      expect(verify.status).toBe(200);

      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'ALICE@EXAMPLE.COM', password: DEFAULT_TEST_PASSWORD });
      expect(login.status).toBe(200);
      expect(login.body.tokenType).toBe('Bearer');
      expect(login.body.accessToken.split('.')).toHaveLength(3);
      expect(typeof login.body.refreshToken).toBe('string');
      expect(login.body.refreshToken.length).toBeGreaterThanOrEqual(60);
      expect(login.body.refreshToken).not.toContain('.');
      expect(login.body.expiresIn).toBe(config.ACCESS_TOKEN_TTL_SECONDS);
      expect(login.body.user).toMatchObject({
        email: DEFAULT_TEST_EMAIL,
        emailVerified: true,
      });
      expect(JSON.stringify(login.body)).not.toContain(DEFAULT_TEST_PASSWORD);
      expect(login.body.user.passwordHash).toBeUndefined();

      const session = await prisma.authSession.findFirst({
        where: { userId: login.body.user.id },
      });
      expect(session).not.toBeNull();
      expect(session?.refreshTokenHash).toBe(hashToken(login.body.refreshToken));
      expect(session?.refreshTokenHash).not.toBe(login.body.refreshToken);
    });

    it('returns identical generic errors for unknown email and wrong password', async () => {
      await registerAndVerify(app);

      const wrongPassword = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DEFAULT_TEST_EMAIL, password: 'WrongPassword1' });
      const unknownEmail = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: DEFAULT_TEST_PASSWORD });

      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(wrongPassword.body.error.message).toBe(unknownEmail.body.error.message);
    });

    it('rejects suspended and disabled accounts after a correct password', async () => {
      await createVerifiedSession(app);

      await prisma.user.update({
        where: { email: DEFAULT_TEST_EMAIL },
        data: { accountStatus: 'SUSPENDED' },
      });
      const suspended = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
      expect(suspended.status).toBe(403);
      expect(suspended.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');

      await prisma.user.update({
        where: { email: DEFAULT_TEST_EMAIL },
        data: { accountStatus: 'DISABLED' },
      });
      const disabled = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
      expect(disabled.status).toBe(403);
      expect(disabled.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');
    });
  });

  describe('email verification', () => {
    it('verifies once and rejects reuse of the same token', async () => {
      await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'carol@example.com', password: DEFAULT_TEST_PASSWORD });
      const email = await waitForEmailTo('carol@example.com');
      const token = extractTokenFromEmail(email);

      const first = await request(app).post('/api/v1/auth/verify-email').send({ token });
      expect(first.status).toBe(200);
      expect(first.body.message).toMatch(/verified/i);

      const user = await prisma.user.findUnique({ where: { email: 'carol@example.com' } });
      expect(user?.emailVerified).toBe(true);
      expect(user?.emailVerifiedAt).toBeInstanceOf(Date);

      const tokenRow = await prisma.emailVerificationToken.findFirst({
        where: { userId: user!.id },
      });
      expect(tokenRow?.usedAt).toBeInstanceOf(Date);

      const second = await request(app).post('/api/v1/auth/verify-email').send({ token });
      expect(second.status).toBe(409);
      expect(second.body.error.code).toBe('TOKEN_ALREADY_USED');
    });

    it('rejects expired verification tokens without verifying the user', async () => {
      await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'dave@example.com', password: DEFAULT_TEST_PASSWORD });
      const token = extractTokenFromEmail(await waitForEmailTo('dave@example.com'));
      const user = await prisma.user.findUniqueOrThrow({ where: { email: 'dave@example.com' } });

      await prisma.emailVerificationToken.updateMany({
        where: { userId: user.id },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      const response = await request(app).post('/api/v1/auth/verify-email').send({ token });
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('TOKEN_EXPIRED');

      const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(reloaded.emailVerified).toBe(false);
    });

    it('rejects unknown verification tokens', async () => {
      const response = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: 'a'.repeat(43) });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('INVALID_TOKEN');
    });

    it('resend-verification issues a new token and invalidates the previous one', async () => {
      await request(app)
        .post('/api/v1/auth/register')
        .send({ email: 'erin@example.com', password: DEFAULT_TEST_PASSWORD });
      const firstToken = extractTokenFromEmail(await waitForEmailTo('erin@example.com'));

      await clearMailpit();
      const resend = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({ email: 'ERIN@example.com' });
      expect(resend.status).toBe(202);
      expect(resend.body.message).toMatch(/if an unverified account exists/i);

      const secondToken = extractTokenFromEmail(await waitForEmailTo('erin@example.com'));
      expect(secondToken).not.toBe(firstToken);

      const oldAttempt = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: firstToken });
      expect(oldAttempt.status).toBe(400);
      expect(oldAttempt.body.error.code).toBe('INVALID_TOKEN');

      const newAttempt = await request(app)
        .post('/api/v1/auth/verify-email')
        .send({ token: secondToken });
      expect(newAttempt.status).toBe(200);
    });

    it('resend-verification responds generically and sends nothing for unknown emails', async () => {
      const response = await request(app)
        .post('/api/v1/auth/resend-verification')
        .send({ email: 'missing@example.com' });

      expect(response.status).toBe(202);
      expect(response.body.message).toMatch(/if an unverified account exists/i);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await countMailpitMessages()).toBe(0);
    });
  });

  describe('GET /api/v1/auth/me', () => {
    it('returns basic authentication info for a valid access token', async () => {
      const session = await createVerifiedSession(app);

      const response = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${session.accessToken}`);

      expect(response.status).toBe(200);
      expect(response.body.user).toMatchObject({
        id: session.user.id,
        email: DEFAULT_TEST_EMAIL,
        emailVerified: true,
        accountStatus: 'ACTIVE',
      });
      expect(response.body.user.passwordHash).toBeUndefined();
    });

    it('rejects missing, invalid and expired access tokens', async () => {
      const missing = await request(app).get('/api/v1/auth/me');
      const invalid = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', 'Bearer not-a-token');

      const expired = jwt.sign(
        { sub: 'x', sid: 'y', email: DEFAULT_TEST_EMAIL, typ: 'access' },
        config.JWT_SECRET,
        {
          algorithm: 'HS256',
          issuer: config.JWT_ISSUER,
          audience: config.JWT_AUDIENCE,
          expiresIn: -10,
        },
      );
      const expiredResponse = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expired}`);

      expect(missing.status).toBe(401);
      expect(missing.body.error.code).toBe('UNAUTHENTICATED');
      expect(invalid.status).toBe(401);
      expect(invalid.body.error.code).toBe('UNAUTHENTICATED');
      expect(expiredResponse.status).toBe(401);
      expect(expiredResponse.body.error.code).toBe('TOKEN_EXPIRED');
    });
  });

  describe('logout endpoints', () => {
    it('revokes the current session and is idempotent', async () => {
      const session = await createVerifiedSession(app);

      const logout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`);
      expect(logout.status).toBe(204);

      const refreshAfterLogout = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: session.refreshToken });
      expect(refreshAfterLogout.status).toBe(401);
      expect(refreshAfterLogout.body.error.code).toBe('INVALID_REFRESH_TOKEN');

      const secondLogout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${session.accessToken}`);
      expect(secondLogout.status).toBe(204);
    });

    it('requires authentication for logout', async () => {
      const response = await request(app).post('/api/v1/auth/logout');
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('logout-all revokes every session of the authenticated user', async () => {
      await registerAndVerify(app);
      const first = await loginAndGetTokens(app);
      const second = await loginAndGetTokens(app);

      const response = await request(app)
        .post('/api/v1/auth/logout-all')
        .set('Authorization', `Bearer ${first.accessToken}`);
      expect(response.status).toBe(204);

      const firstRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      const secondRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: second.refreshToken });
      expect(firstRefresh.status).toBe(401);
      expect(secondRefresh.status).toBe(401);

      const activeSessions = await prisma.authSession.count({
        where: { userId: first.user.id, revokedAt: null },
      });
      expect(activeSessions).toBe(0);
    });
  });

  describe('POST /internal/v1/users/lookup-by-email', () => {
    it('does not expose the internal lookup without the service token', async () => {
      const response = await request(app)
        .post('/internal/v1/users/lookup-by-email')
        .send({ email: 'nobody@example.com' });

      expect([401, 503]).toContain(response.status);
    });

    it('resolves registered emails case-insensitively for authorized internal callers', async () => {
      const token = 'integration-internal-service-token-32-chars';
      const originalToken = config.INTERNAL_SERVICE_TOKEN;
      config.INTERNAL_SERVICE_TOKEN = token;
      try {
        const { userId } = await registerAndVerify(app, 'recipient@example.com');

        const found = await request(app)
          .post('/internal/v1/users/lookup-by-email')
          .set('Authorization', `Bearer ${token}`)
          .send({ email: '  RECIPIENT@Example.COM ' });
        expect(found.status).toBe(200);
        expect(found.body.data).toEqual({
          userId,
          email: 'recipient@example.com',
        });

        const missing = await request(app)
          .post('/internal/v1/users/lookup-by-email')
          .set('Authorization', `Bearer ${token}`)
          .send({ email: 'nobody@example.com' });
        expect(missing.status).toBe(404);
        expect(missing.body.error.code).toBe('NOT_FOUND');

        const invalid = await request(app)
          .post('/internal/v1/users/lookup-by-email')
          .set('Authorization', `Bearer ${token}`)
          .send({ email: 'not-an-email' });
        expect(invalid.status).toBe(400);
        expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

        const wrongToken = await request(app)
          .post('/internal/v1/users/lookup-by-email')
          .set('Authorization', 'Bearer wrong-token-at-least-32-characters-long')
          .send({ email: 'recipient@example.com' });
        expect(wrongToken.status).toBe(403);
        expect(wrongToken.body.error.code).toBe('FORBIDDEN');

        const missingToken = await request(app)
          .post('/internal/v1/users/lookup-by-email')
          .send({ email: 'recipient@example.com' });
        expect(missingToken.status).toBe(401);
      } finally {
        config.INTERNAL_SERVICE_TOKEN = originalToken;
      }
    });
  });
});

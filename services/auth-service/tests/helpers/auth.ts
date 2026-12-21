import type { Express } from 'express';
import request from 'supertest';
import { extractTokenFromEmail, waitForEmailTo } from './mailpit';

export const DEFAULT_TEST_PASSWORD = 'CorrectHorse1';
export const DEFAULT_TEST_EMAIL = 'alice@example.com';

export interface LoginResponseBody {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  user: {
    id: string;
    email: string;
    emailVerified: boolean;
  };
}

/**
 * Register an account over HTTP, read the verification token from the real
 * Mailpit message and verify the email. Used as a precondition for tests that
 * focus on login/session/reset behaviour.
 */
export async function registerAndVerify(
  app: Express,
  email = DEFAULT_TEST_EMAIL,
  password = DEFAULT_TEST_PASSWORD,
): Promise<{ userId: string }> {
  const registerResponse = await request(app)
    .post('/api/v1/auth/register')
    .send({ email, password });

  if (registerResponse.status !== 201) {
    throw new Error(
      `Expected registration to succeed, got ${registerResponse.status}: ${JSON.stringify(registerResponse.body)}`,
    );
  }

  const message = await waitForEmailTo(email);
  const token = extractTokenFromEmail(message);
  const verifyResponse = await request(app).post('/api/v1/auth/verify-email').send({ token });

  if (verifyResponse.status !== 200) {
    throw new Error(
      `Expected verification to succeed, got ${verifyResponse.status}: ${JSON.stringify(verifyResponse.body)}`,
    );
  }

  return { userId: registerResponse.body.user.id as string };
}

/** Log in an existing account and assert success. */
export async function loginAndGetTokens(
  app: Express,
  email = DEFAULT_TEST_EMAIL,
  password = DEFAULT_TEST_PASSWORD,
): Promise<LoginResponseBody> {
  const response = await request(app).post('/api/v1/auth/login').send({ email, password });

  if (response.status !== 200) {
    throw new Error(
      `Expected login to succeed, got ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }

  return response.body as LoginResponseBody;
}

/** Register, verify and log in in one step. */
export async function createVerifiedSession(
  app: Express,
  email = DEFAULT_TEST_EMAIL,
  password = DEFAULT_TEST_PASSWORD,
): Promise<LoginResponseBody> {
  await registerAndVerify(app, email, password);
  return loginAndGetTokens(app, email, password);
}

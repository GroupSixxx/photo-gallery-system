import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import {
  TEST_EMAIL,
  TEST_SESSION_ID,
  TEST_USER_ID,
  bearer,
  signTestAccessToken,
} from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('JWT authentication over HTTP (integration)', () => {
  useIntegrationLifecycle();

  async function expectUnauthenticated(
    response: request.Response,
    code = 'UNAUTHENTICATED',
  ): Promise<void> {
    expect(response.status).toBe(401);
    expect(response.body.error).toMatchObject({ code });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(response.body.data).toBeUndefined();
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toMatch(/stack|at Object\.|jsonwebtoken|JWT_SECRET/i);
  }

  it('rejects missing, non-Bearer, empty and malformed Authorization headers', async () => {
    await expectUnauthenticated(await request(app).get('/api/v1/users/me'));
    await expectUnauthenticated(
      await request(app).get('/api/v1/users/me').set('Authorization', 'Basic abc'),
    );
    await expectUnauthenticated(
      await request(app).get('/api/v1/users/me').set('Authorization', 'Bearer   '),
    );
    await expectUnauthenticated(
      await request(app).get('/api/v1/users/me').set('Authorization', 'Bearer not-a-jwt'),
    );
  });

  it('rejects wrong secret, issuer, audience, algorithm, typ and expired tokens', async () => {
    const cases = [
      signTestAccessToken({ secret: 'wrong-secret-that-is-long-enough-1234567890' }),
      signTestAccessToken({ issuer: 'another-issuer' }),
      signTestAccessToken({ audience: 'another-audience' }),
      signTestAccessToken({ algorithm: 'HS384' }),
      signTestAccessToken({ typ: 'refresh' }),
    ];

    for (const token of cases) {
      await expectUnauthenticated(
        await request(app).get('/api/v1/users/me').set(bearer(token)),
      );
    }

    await expectUnauthenticated(
      await request(app)
        .get('/api/v1/users/me')
        .set(bearer(signTestAccessToken({ expiresIn: -10 }))),
      'TOKEN_EXPIRED',
    );
  });

  it('rejects tokens with missing required claims or non-UUID sub/sid', async () => {
    for (const token of [
      signTestAccessToken({ omit: ['sub'] }),
      signTestAccessToken({ omit: ['sid'] }),
      signTestAccessToken({ omit: ['email'] }),
      signTestAccessToken({ omitJti: true }),
      signTestAccessToken({ sub: 'not-a-uuid' }),
      signTestAccessToken({ sid: 'not-a-uuid' }),
    ]) {
      await expectUnauthenticated(
        await request(app).get('/api/v1/users/me').set(bearer(token)),
      );
    }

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
    await expectUnauthenticated(await request(app).get('/api/v1/users/me').set(bearer(noExp)));
  });

  it('accepts a valid token and derives the caller identity from its sub claim', async () => {
    const response = await request(app)
      .get('/api/v1/users/me')
      .set(bearer(signTestAccessToken()));

    expect(response.status).toBe(200);
    expect(response.body.data.userId).toBe(TEST_USER_ID);
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('protects every profile and preference endpoint', async () => {
    const missingTokenRequests = [
      request(app).get('/api/v1/users/me'),
      request(app).patch('/api/v1/users/me').send({ displayName: 'Alice' }),
      request(app).get('/api/v1/users/me/preferences'),
      request(app).patch('/api/v1/users/me/preferences').send({ locale: 'fr' }),
      request(app).get('/api/v1/users/11111111-1111-4111-8111-111111111111'),
    ];

    for (const pending of missingTokenRequests) {
      const response = await pending;
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });
});

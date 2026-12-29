import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { authenticate } from '../../src/middleware/authenticate';
import { errorHandler } from '../../src/middleware/error-handler';
import { requestContext } from '../../src/middleware/request-context';
import { TEST_OTHER_USER_ID, TEST_USER_ID, bearer, signTestAccessToken } from '../helpers/auth';

function buildApp(): express.Express {
  const app = express();
  app.use(requestContext);
  app.get('/protected', authenticate, (req, res) => {
    res.json({ auth: req.auth, headerUserId: req.headers['x-user-id'] });
  });
  app.use(errorHandler);
  return app;
}

describe('authenticate middleware', () => {
  const app = buildApp();

  it('attaches req.auth derived only from the verified token', async () => {
    const response = await request(app)
      .get('/protected')
      .set(bearer(signTestAccessToken()))
      .set('X-User-Id', TEST_OTHER_USER_ID);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      auth: {
        sub: TEST_USER_ID,
        sid: '22222222-2222-4222-8222-222222222222',
        email: 'alice@example.com',
        typ: 'access',
      },
      headerUserId: TEST_OTHER_USER_ID,
    });
  });

  it('rejects missing, non-Bearer, empty and invalid Authorization headers', async () => {
    const cases = [
      request(app).get('/protected'),
      request(app).get('/protected').set('Authorization', `Basic ${signTestAccessToken()}`),
      request(app).get('/protected').set('Authorization', 'Bearer   '),
      request(app).get('/protected').set('Authorization', 'Bearer not-a-jwt'),
    ];

    for (const pending of cases) {
      const response = await pending;
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
      expect(response.body.auth).toBeUndefined();
    }
  });

  it('rejects expired tokens with TOKEN_EXPIRED', async () => {
    const response = await request(app)
      .get('/protected')
      .set(bearer(signTestAccessToken({ expiresIn: -10 })));

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('TOKEN_EXPIRED');
  });

  it('never trusts X-User-Id as authentication', async () => {
    const response = await request(app).get('/protected').set('X-User-Id', TEST_OTHER_USER_ID);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });
});

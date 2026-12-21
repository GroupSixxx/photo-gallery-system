import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { errorHandler } from '../../src/middleware/error-handler';
import { authenticate } from '../../src/middleware/authenticate';
import { signAccessToken } from '../../src/utils/jwt';

function buildProtectedApp(): express.Express {
  const app = express();
  app.get('/protected', authenticate, (req, res) => {
    res.json({ auth: req.auth });
  });
  app.use(errorHandler);
  return app;
}

describe('authenticate middleware', () => {
  it('rejects a request with no Authorization header', async () => {
    const response = await request(buildProtectedApp()).get('/protected');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects non-Bearer schemes and malformed tokens', async () => {
    const app = buildProtectedApp();

    const basic = await request(app).get('/protected').set('Authorization', 'Basic abc');
    const malformed = await request(app).get('/protected').set('Authorization', 'Bearer not-a-jwt');
    const empty = await request(app).get('/protected').set('Authorization', 'Bearer ');

    expect(basic.status).toBe(401);
    expect(malformed.status).toBe(401);
    expect(empty.status).toBe(401);
  });

  it('attaches verified claims to req.auth for a valid token', async () => {
    const signed = signAccessToken({
      userId: '11111111-1111-4111-8111-111111111111',
      sessionId: '22222222-2222-4222-8222-222222222222',
      email: 'alice@example.com',
    });

    const response = await request(buildProtectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${signed.token}`);

    expect(response.status).toBe(200);
    expect(response.body.auth).toEqual({
      sub: '11111111-1111-4111-8111-111111111111',
      sid: '22222222-2222-4222-8222-222222222222',
      email: 'alice@example.com',
      typ: 'access',
    });
  });

  it('rejects expired tokens with TOKEN_EXPIRED', async () => {
    const expired = jwt.sign(
      {
        sub: '11111111-1111-4111-8111-111111111111',
        sid: '22222222-2222-4222-8222-222222222222',
        email: 'alice@example.com',
        typ: 'access',
      },
      config.JWT_SECRET,
      {
        algorithm: 'HS256',
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE,
        expiresIn: -5,
      },
    );

    const response = await request(buildProtectedApp())
      .get('/protected')
      .set('Authorization', `Bearer ${expired}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('TOKEN_EXPIRED');
  });
});

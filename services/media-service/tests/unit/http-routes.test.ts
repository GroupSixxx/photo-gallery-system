import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';

function signTestJwt(userId = randomUUID()): string {
  return jwt.sign(
    { sub: userId, sid: randomUUID(), email: 'tester@example.com', typ: 'access' },
    process.env.JWT_SECRET!,
    {
      algorithm: 'HS256',
      issuer: process.env.JWT_ISSUER!,
      audience: process.env.JWT_AUDIENCE!,
      expiresIn: 300,
    },
  );
}

describe('HTTP routes & security middleware', () => {
  const app = createApp();

  it('serves liveness check at GET /health without auth', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'media-service' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('rejects unauthenticated access to media routes with 401', async () => {
    const res = await request(app).get('/api/v1/media-items');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects invalid UUID params with 400 validation envelope', async () => {
    const res = await request(app)
      .get('/api/v1/media-items/not-a-uuid')
      .set('Authorization', `Bearer ${signTestJwt()}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects missing/wrong internal worker token on callback endpoint', async () => {
    const id = randomUUID();
    const missing = await request(app)
      .post(`/internal/v1/media-items/${id}/processing-results`)
      .send({});
    expect(missing.status).toBe(401);

    const wrong = await request(app)
      .post(`/internal/v1/media-items/${id}/processing-results`)
      .set('Authorization', 'Bearer wrong-token-that-does-not-match')
      .send({});
    expect(wrong.status).toBe(403);
  });

  it('rejects non-image uploads with 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const res = await request(app)
      .post('/api/v1/media-items')
      .set('Authorization', `Bearer ${signTestJwt()}`)
      .attach('file', Buffer.from('<svg></svg>'), { filename: 'evil.jpg', contentType: 'image/jpeg' });
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });


  it('requires authentication and a valid body for PATCH media metadata edits', async () => {
    const id = randomUUID();
    const unauthenticated = await request(app)
      .patch(`/api/v1/media-items/${id}`)
      .send({ originalFilename: 'renamed.png' });
    expect(unauthenticated.status).toBe(401);

    const invalid = await request(app)
      .patch(`/api/v1/media-items/${id}`)
      .set('Authorization', `Bearer ${signTestJwt()}`)
      .send({ originalFilename: '' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns standard JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

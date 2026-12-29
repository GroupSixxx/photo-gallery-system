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

describe('Reporting Service HTTP routes', () => {
  const app = createApp();

  it('serves liveness check at GET /health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'reporting-service' });
  });

  it('rejects unauthenticated requests with 401', async () => {
    expect((await request(app).get('/api/v1/reports/summary')).status).toBe(401);
    expect((await request(app).get('/api/v1/reports/storage')).status).toBe(401);
  });

  it('rejects invalid activity date filters with 400', async () => {
    const res = await request(app)
      .get('/api/v1/reports/activity?from=bad-date')
      .set('Authorization', `Bearer ${signTestJwt()}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/unknown');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

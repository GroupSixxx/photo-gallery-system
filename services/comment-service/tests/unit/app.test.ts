import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signTestAccessToken } from '../helpers/auth';

describe('Comment Service Express app', () => {
  it('sets security headers, disables x-powered-by, and echoes x-request-id', async () => {
    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('supports CORS preflight for GET, POST, PATCH, and DELETE on allowed origins', async () => {
    const app = createApp();
    const res = await request(app)
      .options('/api/v1/comments')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'PATCH');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(res.headers['access-control-allow-methods']).toContain('DELETE');
  });

  it('rejects malformed JSON bodies with 400 VALIDATION_ERROR', async () => {
    const app = createApp();
    const token = signTestAccessToken();
    const res = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/json')
      .send('{"content":');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.requestId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it('rejects oversized JSON payloads over 16kb with 413 PAYLOAD_TOO_LARGE', async () => {
    const app = createApp();
    const token = signTestAccessToken();
    const huge = JSON.stringify({ content: 'a'.repeat(20 * 1024) });

    const res = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'application/json')
      .send(huge);

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns standard 404 NOT_FOUND for unknown routes', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });
});

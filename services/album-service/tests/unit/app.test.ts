import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { mediaEventsConsumer } from '../../src/consumers/media-events.consumer';
import { outboxDispatcher } from '../../src/events/outbox-dispatcher';

const app = createApp();

describe('Express app security and error baseline', () => {
  it('applies Helmet headers, removes x-powered-by, and emits a request id', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['content-security-policy']).toBeTruthy();
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it('generates a new request id rather than trusting a client-supplied value', async () => {
    const response = await request(app)
      .get('/health')
      .set('X-Request-Id', '11111111-1111-4111-8111-111111111111');

    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.headers['x-request-id']).not.toBe(
      '11111111-1111-4111-8111-111111111111',
    );
  });

  it('allows documented methods from allowlisted origins and blocks others', async () => {
    const allowed = await request(app)
      .options('/api/v1/albums')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(allowed.status).toBeLessThan(300);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const methods = allowed.headers['access-control-allow-methods'] as string;
    for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']) {
      expect(methods).toContain(method);
    }
    expect(allowed.headers['access-control-allow-headers']).toMatch(/Authorization/i);

    const blocked = await request(app)
      .options('/api/v1/albums')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns standard JSON error envelopes for unknown routes, malformed JSON and oversized bodies', async () => {
    const missing = await request(app).get('/does-not-exist');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Route not found.' });
    expect(missing.body.error.requestId).toBe(missing.headers['x-request-id']);

    const malformed = await request(app)
      .post('/api/v1/albums')
      .set('Content-Type', 'application/json')
      .send('{"title":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    expect(malformed.body.error.requestId).toBe(malformed.headers['x-request-id']);
    expect(JSON.stringify(malformed.body)).not.toMatch(/stack|SyntaxError|at Object/i);

    const oversized = await request(app)
      .post('/api/v1/albums')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ title: 'ok', description: 'x'.repeat(20_000) }));
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(oversized.body.error.requestId).toBe(oversized.headers['x-request-id']);
  });

  it('createApp does not start the consumer or outbox dispatcher', () => {
    const consumerStart = vi.spyOn(mediaEventsConsumer, 'start');
    const outboxStart = vi.spyOn(outboxDispatcher, 'start');

    createApp();

    expect(consumerStart).not.toHaveBeenCalled();
    expect(outboxStart).not.toHaveBeenCalled();
    consumerStart.mockRestore();
    outboxStart.mockRestore();
  });
});

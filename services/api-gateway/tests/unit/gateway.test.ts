import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { loadConfig } from '../../src/config';

describe('API Gateway integration & edge security', () => {
  let upstreamServer: http.Server;
  let upstreamPort = 0;
  let lastReceivedHeaders: http.IncomingHttpHeaders = {};
  let lastReceivedPath = '';

  beforeAll(async () => {
    upstreamServer = http.createServer((req, res) => {
      lastReceivedHeaders = req.headers;
      lastReceivedPath = req.url ?? '';

      if (req.url === '/health/ready') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ready' }));
        return;
      }

      if (req.url === '/api/v1/auth/slow') {
        setTimeout(() => {
          res.writeHead(200);
          res.end('late');
        }, 1200);
        return;
      }

      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            proxiedPath: req.url,
            requestId: req.headers['x-request-id'],
            bodyLength: Buffer.concat(chunks).length,
          }),
        );
      });
    });

    await new Promise<void>((resolve) => {
      upstreamServer.listen(0, '127.0.0.1', () => {
        upstreamPort = (upstreamServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
  });

  function makeTestApp(overrides: NodeJS.ProcessEnv = {}) {
    return createApp(
      loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        CORS_ORIGINS: 'http://localhost:3000',
        ENABLE_AUTH_ROUTE: 'true',
        AUTH_SERVICE_URL: `http://127.0.0.1:${upstreamPort}`,
        ENABLE_MEDIA_ROUTE: 'false',
        ENABLE_USER_ROUTE: 'false',
        ENABLE_ALBUM_ROUTE: 'false',
        ENABLE_COMMENT_ROUTE: 'false',
        ENABLE_SHARING_ROUTE: 'false',
        ENABLE_NOTIFICATION_ROUTE: 'false',
        ENABLE_REPORTING_ROUTE: 'false',
        UPSTREAM_TIMEOUT_MS: '500',
        DEFAULT_BODY_LIMIT_BYTES: '1024',
        ...overrides,
      }),
    );
  }

  it('serves /health and /health/ready for enabled operational services', async () => {
    const app = makeTestApp();
    const live = await request(app).get('/health');
    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'ok', service: 'api-gateway' });

    const ready = await request(app).get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ready', checks: { auth: 'up' } });
  });

  it('proxies /api/v1/auth, replaces spoofed X-Request-Id, and strips identity headers', async () => {
    const app = makeTestApp();
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Request-Id', 'spoofed-client-id')
      .set('X-User-Id', 'attacker-id')
      .set('X-Service-Identity', 'fake-worker')
      .send({ email: 'a@b.com' });

    expect(res.status).toBe(200);
    expect(lastReceivedPath).toBe('/api/v1/auth/login');
    expect(lastReceivedHeaders['x-user-id']).toBeUndefined();
    expect(lastReceivedHeaders['x-service-identity']).toBeUndefined();
    expect(lastReceivedHeaders['x-request-id']).not.toBe('spoofed-client-id');
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
  });

  it('returns 503 JSON for disabled/unimplemented service routes', async () => {
    const app = makeTestApp();
    const res = await request(app).get('/api/v1/albums');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('blocks /internal routes outright with 404', async () => {
    const app = makeTestApp();
    const res = await request(app).post('/internal/v1/media-items/123/processing-results');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('enforces body size limit with 413 PAYLOAD_TOO_LARGE', async () => {
    const app = makeTestApp();
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ padding: 'x'.repeat(2048) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('maps upstream timeouts to 504 GATEWAY_TIMEOUT and down upstreams to 502 BAD_GATEWAY', async () => {
    const timeoutApp = makeTestApp({ UPSTREAM_TIMEOUT_MS: '500' });
    const timedOut = await request(timeoutApp).get('/api/v1/auth/slow');
    expect(timedOut.status).toBe(504);
    expect(timedOut.body.error.code).toBe('GATEWAY_TIMEOUT');

    const deadApp = makeTestApp({ AUTH_SERVICE_URL: 'http://127.0.0.1:1' });
    const badGw = await request(deadApp).get('/api/v1/auth/me');
    expect(badGw.status).toBe(502);
    expect(badGw.body.error.code).toBe('BAD_GATEWAY');
  });

  it('handles CORS allow-list properly', async () => {
    const app = makeTestApp();
    const allowed = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const denied = await request(app)
      .options('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});

import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { redis } from '../../src/lib/redis';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('health endpoints (integration)', () => {
  useIntegrationLifecycle();

  afterEach(() => {
    config.RATE_LIMIT_ENABLED = false;
    vi.restoreAllMocks();
  });

  it('GET /health reports liveness without dependency checks or configuration details', async () => {
    const dbSpy = vi.spyOn(prisma, '$queryRaw');
    const redisSpy = vi.spyOn(redis, 'ping');

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'ok', service: 'user-service', version: '0.1.0' });
    expect(typeof response.body.uptimeSeconds).toBe('number');
    expect(typeof response.body.timestamp).toBe('string');
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(dbSpy).not.toHaveBeenCalled();
    expect(redisSpy).not.toHaveBeenCalled();

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toMatch(/postgres(ql)?:\/\//i);
    expect(serialized).not.toMatch(/password|secret|redis/i);
  });

  it('GET /health/ready returns 200 when database and enabled Redis are reachable', async () => {
    config.RATE_LIMIT_ENABLED = true;
    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ready',
      service: 'user-service',
      checks: { database: 'up', redis: 'up' },
    });
    expect(response.body.timestamp).toEqual(expect.any(String));
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toMatch(/postgres(ql)?:\/\//i);
    expect(serialized).not.toMatch(/password|secret|stack/i);
  });

  it('GET /health/ready returns 503 when PostgreSQL is unavailable', async () => {
    config.RATE_LIMIT_ENABLED = false;
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('connection refused'));

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'not_ready',
      checks: { database: 'down' },
    });
    expect(response.body.checks.redis).toBeUndefined();
    expect(JSON.stringify(response.body)).not.toMatch(/connection refused|stack|postgres/i);
  });

  it('GET /health/ready returns 503 when Redis is unavailable and rate limiting is enabled', async () => {
    config.RATE_LIMIT_ENABLED = true;
    vi.spyOn(redis, 'ping').mockRejectedValueOnce(new Error('redis down'));

    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'not_ready',
      checks: { database: 'up', redis: 'down' },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/redis down|stack|password/i);
  });

  it('returns a JSON 404 with the standard error envelope for unknown routes', async () => {
    const response = await request(app).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toMatch(/stack|at Object\./);
  });
});

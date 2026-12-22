import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { redis } from '../../src/lib/redis';
import { errorHandler } from '../../src/middleware/error-handler';
import { createRateLimiter } from '../../src/middleware/rate-limit';
import { requestContext } from '../../src/middleware/request-context';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('Redis-backed rate limiting (integration)', () => {
  useIntegrationLifecycle();

  const keysPattern = `${config.COMMENT_SERVICE_REDIS_KEY_PREFIX}:rl:*`;

  async function clearTestRateLimitKeys(): Promise<void> {
    const keys = await redis.keys(keysPattern);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  }

  beforeAll(async () => {
    await redis.ping();
    await clearTestRateLimitKeys();
  });

  afterAll(async () => {
    await clearTestRateLimitKeys();
  });

  it('enforces fixed-window limits in real Redis under the test prefix', async () => {
    const limiterName = `test-${randomUUID().slice(0, 8)}`;
    const app = express();
    app.use(requestContext);
    app.get(
      '/limited',
      createRateLimiter({ name: limiterName, max: 2, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    app.use(errorHandler);

    const r1 = await request(app).get('/limited');
    const r2 = await request(app).get('/limited');
    const r3 = await request(app).get('/limited');

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.error.code).toBe('RATE_LIMITED');
    expect(r3.headers['ratelimit-limit']).toBeDefined();
  });

  it('fails closed when Redis commands reject without allowing the protected handler to execute', async () => {
    const limiterName = `fail-closed-${randomUUID().slice(0, 8)}`;
    let handlerCalled = false;
    const app = express();
    app.use(requestContext);
    app.get(
      '/protected',
      createRateLimiter({ name: limiterName, max: 10, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        handlerCalled = true;
        res.status(200).json({ ok: true });
      },
    );
    app.use(errorHandler);

    const redisCallSpy = vi
      .spyOn(redis, 'call')
      .mockRejectedValue(new Error('ECONNREFUSED redis://:secret@redis:6379'));

    try {
      const res = await request(app).get('/protected');

      expect(handlerCalled).toBe(false);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred.',
          requestId: res.headers['x-request-id'],
        },
      });
    } finally {
      redisCallSpy.mockRestore();
    }

    // Confirm Redis remains healthy and requests succeed again after restoration.
    const recovered = await request(app).get('/protected');
    expect(recovered.status).toBe(200);
    expect(handlerCalled).toBe(true);
  });
});

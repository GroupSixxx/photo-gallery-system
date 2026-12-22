import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { redis } from '../../src/lib/redis';
import { errorHandler } from '../../src/middleware/error-handler';
import { createRateLimiter } from '../../src/middleware/rate-limit';

describe('Redis-backed rate limiting (integration)', () => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const limiterName = `test-limit-${uniqueSuffix}`;
  const otherLimiterName = `test-limit-other-${uniqueSuffix}`;

  afterAll(async () => {
    const keys = await redis.keys(`${config.USER_SERVICE_REDIS_KEY_PREFIX}:rl:test-limit-*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    redis.disconnect();
  });

  it('allows requests up to the limit then returns 429 RATE_LIMITED using the service Redis prefix', async () => {
    const app = express();
    app.patch(
      '/limited',
      createRateLimiter({ name: limiterName, max: 3, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const allowed = await request(app).patch('/limited');
      expect(allowed.status).toBe(200);
      expect(allowed.headers['ratelimit-limit']).toBe('3');
    }

    const blocked = await request(app).patch('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['ratelimit-remaining'])).toBe(0);

    const keys = await redis.keys(`${config.USER_SERVICE_REDIS_KEY_PREFIX}:rl:${limiterName}:*`);
    expect(keys.length).toBeGreaterThan(0);
  });

  it('keeps counters separate per limiter name and passes through when disabled', async () => {
    const app = express();
    app.get(
      '/first',
      createRateLimiter({ name: limiterName, max: 1, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.get(
      '/second',
      createRateLimiter({ name: otherLimiterName, max: 1, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.get(
      '/disabled',
      createRateLimiter({ name: `disabled-${uniqueSuffix}`, max: 1, enabled: false }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);

    expect((await request(app).get('/first')).status).toBe(429);
    expect((await request(app).get('/second')).status).toBe(200);
    expect((await request(app).get('/second')).status).toBe(429);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await request(app).get('/disabled')).status).toBe(200);
    }
  });
});

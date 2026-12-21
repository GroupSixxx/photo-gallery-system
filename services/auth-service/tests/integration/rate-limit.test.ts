import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { errorHandler } from '../../src/middleware/error-handler';
import { createRateLimiter } from '../../src/middleware/rate-limit';
import { redis } from '../../src/lib/redis';

/**
 * Rate-limiter behaviour is exercised against the real Redis instance with a
 * tiny dedicated Express app, so the production auth endpoints' limits
 * (disabled in the test env) do not interfere with functional tests.
 */
describe('Redis-backed rate limiting (integration)', () => {
  const uniqueSuffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const limiterName = `test-limit-${uniqueSuffix}`;
  const otherLimiterName = `test-limit-other-${uniqueSuffix}`;

  afterAll(async () => {
    const keys = await redis.keys(`${config.REDIS_KEY_PREFIX}:rl:test-limit-*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    redis.disconnect();
  });

  it('allows up to the configured maximum and then returns 429 RATE_LIMITED', async () => {
    const app = express();
    app.post(
      '/limited',
      createRateLimiter({ name: limiterName, max: 3, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const allowed = await request(app).post('/limited');
      expect(allowed.status).toBe(200);
      expect(allowed.headers['ratelimit-limit']).toBe('3');
    }

    const blocked = await request(app).post('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['ratelimit-remaining'])).toBe(0);
  });

  it('keeps separate counters for separate limiter names', async () => {
    const app = express();
    app.post(
      '/first',
      createRateLimiter({ name: limiterName, max: 1, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.post(
      '/second',
      createRateLimiter({ name: otherLimiterName, max: 1, windowMs: 60_000, enabled: true }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(errorHandler);

    // The previous test already exhausted `limiterName` within the window.
    expect((await request(app).post('/first')).status).toBe(429);

    expect((await request(app).post('/second')).status).toBe(200);
    expect((await request(app).post('/second')).status).toBe(429);
  });

  it('passes requests through when explicitly disabled', async () => {
    const app = express();
    app.post(
      '/disabled',
      createRateLimiter({ name: `disabled-${uniqueSuffix}`, max: 1, enabled: false }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await request(app).post('/disabled')).status).toBe(200);
    }
  });
});

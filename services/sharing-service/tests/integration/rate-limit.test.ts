import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { redis } from '../../src/lib/redis';
import { errorHandler } from '../../src/middleware/error-handler';
import { createRateLimiter } from '../../src/middleware/rate-limit';
import { requestContext } from '../../src/middleware/request-context';
import { sharingService } from '../../src/services/sharing.service';
import { signTestAccessToken } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

useIntegrationLifecycle();

async function clearTestRateLimitKeys(): Promise<void> {
  const prefix = `${config.SHARING_SERVICE_REDIS_KEY_PREFIX}:rl:*`;
  let cursor = '0';
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', prefix, 'COUNT', '100');
    cursor = nextCursor;
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } while (cursor !== '0');
}

describe('Redis-backed rate limiting integration', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await clearTestRateLimitKeys().catch(() => undefined);
  });

  it('enforces real Redis request limits and returns 429 RATE_LIMITED once exceeded', async () => {
    const limiterApp = express();
    limiterApp.use(requestContext);
    limiterApp.get(
      '/limited',
      createRateLimiter({ name: `shares-rl-${randomUUID().slice(0, 8)}`, max: 2, enabled: true }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      },
    );
    limiterApp.use(errorHandler);

    await request(limiterApp).get('/limited').expect(200);
    await request(limiterApp).get('/limited').expect(200);

    const blocked = await request(limiterApp).get('/limited').expect(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('fails closed with 503 SERVICE_UNAVAILABLE without invoking protected handlers when Redis rejects', async () => {
    const originalEnabled = config.RATE_LIMIT_ENABLED;
    config.RATE_LIMIT_ENABLED = true;

    const app = createApp();
    const token = signTestAccessToken();
    const redisSpy = vi
      .spyOn(redis, 'call')
      .mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6380 password=secret'));
    const listSpy = vi.spyOn(sharingService, 'listOutgoingShares');

    try {
      const response = await request(app)
        .get('/api/v1/sharing/shares')
        .set('Authorization', `Bearer ${token}`);

      expect(redisSpy).toHaveBeenCalled();
      expect(listSpy).not.toHaveBeenCalled();
      expect(response.status).toBe(503);
      expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
      expect(JSON.stringify(response.body)).not.toMatch(/ECONNREFUSED|6380|secret|redis/i);
    } finally {
      listSpy.mockRestore();
      redisSpy.mockRestore();
      config.RATE_LIMIT_ENABLED = originalEnabled;
    }
  });
});

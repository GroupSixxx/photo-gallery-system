import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { redis } from '../../src/lib/redis';
import { bearer, signTestAccessToken, TEST_USER_ID } from '../helpers/auth';
import { clearAlbumTestRedisKeys } from '../helpers/database';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

const ORIGINAL_SETTINGS = {
  enabled: config.RATE_LIMIT_ENABLED,
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  readMax: config.RATE_LIMIT_READ_MAX,
  writeMax: config.RATE_LIMIT_WRITE_MAX,
};

describe('Redis-backed rate limiting (integration)', () => {
  useIntegrationLifecycle();

  const auth = bearer(signTestAccessToken({ sub: TEST_USER_ID }));

  afterEach(async () => {
    config.RATE_LIMIT_ENABLED = ORIGINAL_SETTINGS.enabled;
    config.RATE_LIMIT_WINDOW_MS = ORIGINAL_SETTINGS.windowMs;
    config.RATE_LIMIT_READ_MAX = ORIGINAL_SETTINGS.readMax;
    config.RATE_LIMIT_WRITE_MAX = ORIGINAL_SETTINGS.writeMax;
    await clearAlbumTestRedisKeys();
    vi.restoreAllMocks();
  });

  function enableLimits(readMax = 2, writeMax = 1): void {
    config.RATE_LIMIT_ENABLED = true;
    config.RATE_LIMIT_WINDOW_MS = 60_000;
    config.RATE_LIMIT_READ_MAX = readMax;
    config.RATE_LIMIT_WRITE_MAX = writeMax;
  }

  it('enforces separate read/write limits through real Redis under the dedicated test prefix', async () => {
    enableLimits(2, 1);
    const limitedApp = createApp();

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const allowed = await request(limitedApp).get('/api/v1/albums').set(auth);
      expect(allowed.status).toBe(200);
      expect(allowed.headers['ratelimit-limit']).toBe('2');
    }

    const blockedRead = await request(limitedApp).get('/api/v1/albums').set(auth);
    expect(blockedRead.status).toBe(429);
    expect(blockedRead.body.error).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
    });
    expect(blockedRead.body.error.requestId).toBe(blockedRead.headers['x-request-id']);
    expect(Number(blockedRead.headers['ratelimit-remaining'])).toBe(0);

    const keys = await redis.keys(
      `${config.ALBUM_SERVICE_REDIS_KEY_PREFIX}:rl:album-read:*`,
    );
    expect(keys.length).toBeGreaterThan(0);

    const firstWrite = await request(limitedApp)
      .post('/api/v1/albums')
      .set(auth)
      .send({ title: 'Within Write Limit' });
    expect(firstWrite.status).toBe(201);
    expect(firstWrite.headers['ratelimit-limit']).toBe('1');

    const blockedWrite = await request(limitedApp)
      .post('/api/v1/albums')
      .set(auth)
      .send({ title: 'Over Write Limit' });
    expect(blockedWrite.status).toBe(429);
    expect(blockedWrite.body.error.code).toBe('RATE_LIMITED');
    expect(await redis.keys(`${config.ALBUM_SERVICE_REDIS_KEY_PREFIX}:rl:album-write:*`)).not.toHaveLength(0);
  });

  it('fails closed with a safe error envelope when the Redis store is unavailable', async () => {
    enableLimits(100, 100);
    const limitedApp = createApp();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(redis, 'call').mockRejectedValueOnce(
      new Error('Redis unavailable postgresql://user:hunter2@redis:6379'),
    );

    const response = await request(limitedApp).get('/api/v1/albums').set(auth);

    expect(response.status).toBe(500);
    expect(response.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toMatch(/hunter2|redis unavailable/i);
    const logged = String(stderr.mock.calls.map((call) => String(call[0])).join(''));
    expect(logged).not.toContain('hunter2');
    expect(logged).toContain('[REDACTED]');
  });

  it('passes through without touching Redis when rate limiting is disabled', async () => {
    config.RATE_LIMIT_ENABLED = false;
    config.RATE_LIMIT_READ_MAX = 1;
    const unlimitedApp = createApp();

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await request(unlimitedApp).get('/api/v1/albums').set(auth);
      expect(response.status).toBe(200);
    }
    expect(await redis.keys(`${config.ALBUM_SERVICE_REDIS_KEY_PREFIX}:rl:*`)).toHaveLength(0);
  });
});

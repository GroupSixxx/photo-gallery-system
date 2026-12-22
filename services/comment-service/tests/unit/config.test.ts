import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://comment_service:pw@127.0.0.1:5436/comment_db_test?schema=public',
  JWT_SECRET: 'a_very_secure_test_secret_at_least_32_bytes',
  REDIS_PASSWORD: 'redis_test_password',
  RABBITMQ_URL: 'amqp://photo_gallery:pw@127.0.0.1:5672',
};

describe('Comment Service config', () => {
  it('loads valid test defaults and parses CORS origins', () => {
    const cfg = loadConfig({
      ...baseEnv,
      CORS_ORIGINS: 'http://localhost:3000, http://localhost:5173 ',
    });

    expect(cfg.PORT).toBe(4005);
    expect(cfg.COMMENT_SERVICE_REDIS_KEY_PREFIX).toBe('comment-service');
    expect(cfg.RABBITMQ_EXCHANGE).toBe('comment.events');
    expect(cfg.ALBUM_EVENTS_EXCHANGE).toBe('album.events');
    expect(cfg.MEDIA_EVENTS_EXCHANGE).toBe('media.events');
    expect(cfg.corsOrigins).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  });

  it('requires comment_db in development/production and comment_db_test in test', () => {
    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://comment_service:pw@127.0.0.1:5436/comment_db',
      }),
    ).toThrow(/comment_db_test/);

    expect(() =>
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://comment_service:pw@127.0.0.1:5436/comment_db_test',
      }),
    ).toThrow(/comment_db/);

    expect(
      loadConfig({
        ...baseEnv,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://comment_service:pw@127.0.0.1:5436/comment_db',
      }).NODE_ENV,
    ).toBe('production');
  });

  it('never leaks secret values in validation error messages', () => {
    const shortSecret = 'too_short_secret_value_123';
    const badRedisPassword = '';

    expect(() =>
      loadConfig({
        ...baseEnv,
        JWT_SECRET: shortSecret,
        REDIS_PASSWORD: badRedisPassword,
      }),
    ).toThrow(/JWT_SECRET/);

    try {
      loadConfig({ ...baseEnv, JWT_SECRET: shortSecret });
    } catch (error) {
      expect((error as Error).message).not.toContain(shortSecret);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

function baseEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL:
      'postgresql://album_service:password@127.0.0.1:5436/album_db_test?schema=public',
    JWT_SECRET: 'a'.repeat(64),
    REDIS_PASSWORD: 'redis-password',
    RABBITMQ_URL: 'amqp://user:pass@127.0.0.1:5672',
    ...overrides,
  };
}

describe('Album Service config validation', () => {
  it('loads a valid test configuration and normalizes CORS origins', () => {
    const loaded = loadConfig(
      baseEnv({
        CORS_ORIGINS: ' http://localhost:3000 , https://example.test ,',
        RATE_LIMIT_ENABLED: 'false',
        TRUST_PROXY: 'true',
        PORT: '4010',
      }),
    );

    expect(loaded.NODE_ENV).toBe('test');
    expect(loaded.PORT).toBe(4010);
    expect(loaded.RATE_LIMIT_ENABLED).toBe(false);
    expect(loaded.TRUST_PROXY).toBe(true);
    expect(loaded.corsOrigins).toEqual(['http://localhost:3000', 'https://example.test']);
    expect(loaded.MEDIA_SERVICE_URL).toBe('http://media-service:4004');
    expect(loaded.RABBITMQ_EXCHANGE).toBe('album.events');
    expect(loaded.ALBUM_SERVICE_REDIS_KEY_PREFIX).toBe('album-service');
  });

  it('accepts album_db in production and rejects album_db_test', () => {
    const production = loadConfig(
      baseEnv({
        NODE_ENV: 'production',
        DATABASE_URL:
          'postgresql://album_service:password@127.0.0.1:5436/album_db?schema=public',
      }),
    );
    expect(production.NODE_ENV).toBe('production');

    expect(() =>
      loadConfig(
        baseEnv({
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://album_service:password@127.0.0.1:5436/album_db_test?schema=public',
        }),
      ),
    ).toThrow(/album_db/);
  });

  it('refuses to run tests against album_db or another database', () => {
    expect(() =>
      loadConfig(
        baseEnv({
          DATABASE_URL:
            'postgresql://album_service:password@127.0.0.1:5436/album_db?schema=public',
        }),
      ),
    ).toThrow(/album_db_test/);

    expect(() =>
      loadConfig(
        baseEnv({
          DATABASE_URL:
            'postgresql://album_service:password@127.0.0.1:5436/other_db?schema=public',
        }),
      ),
    ).toThrow(/album_db_test/);
  });

  it('validates required secrets, URL formats, ranges and enums', () => {
    expect(() => loadConfig(baseEnv({ JWT_SECRET: 'too-short' }))).toThrow(/JWT_SECRET/);
    expect(() => loadConfig(baseEnv({ REDIS_PASSWORD: '' }))).toThrow(/REDIS_PASSWORD/);
    expect(() => loadConfig(baseEnv({ RABBITMQ_URL: 'http://invalid' }))).toThrow(
      /RABBITMQ_URL/,
    );
    expect(() => loadConfig(baseEnv({ DATABASE_URL: 'mysql://x/y' }))).toThrow(
      /DATABASE_URL/,
    );
    expect(() => loadConfig(baseEnv({ PORT: '70000' }))).toThrow(/PORT/);
    expect(() => loadConfig(baseEnv({ RATE_LIMIT_ENABLED: 'yes' }))).toThrow(
      /RATE_LIMIT_ENABLED/,
    );
    expect(() => loadConfig(baseEnv({ LOG_LEVEL: 'trace' }))).toThrow(/LOG_LEVEL/);
    expect(() => loadConfig(baseEnv({ CONSUMER_PREFETCH: '100' }))).toThrow(
      /CONSUMER_PREFETCH/,
    );
    expect(() => loadConfig(baseEnv({ MEDIA_SERVICE_URL: 'not-a-url' }))).toThrow(
      /MEDIA_SERVICE_URL/,
    );
  });

  it('never includes secret values in validation error messages', () => {
    const secret = 'super-secret-value-that-must-not-leak';
    let message = '';
    try {
      loadConfig(baseEnv({ JWT_SECRET: 'short', REDIS_PASSWORD: secret }));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/JWT_SECRET/);
    expect(message).not.toContain(secret);
  });
});

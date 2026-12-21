import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

const validEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://user_service:secret@localhost:5436/user_db?schema=public',
  JWT_SECRET: 'test-secret-that-is-longer-than-thirty-two-characters',
  REDIS_PASSWORD: 'redis-secret',
};

describe('User Service loadConfig', () => {
  it('applies documented defaults when optional variables are absent', () => {
    const config = loadConfig(validEnv);

    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(4002);
    expect(config.LOG_LEVEL).toBe('info');
    expect(config.TRUST_PROXY).toBe(false);
    expect(config.JWT_ISSUER).toBe('photo-gallery-auth');
    expect(config.JWT_AUDIENCE).toBe('photo-gallery-api');
    expect(config.REDIS_HOST).toBe('redis');
    expect(config.REDIS_PORT).toBe(6379);
    expect(config.USER_SERVICE_REDIS_KEY_PREFIX).toBe('user-service');
    expect(config.RATE_LIMIT_ENABLED).toBe(true);
    expect(config.RATE_LIMIT_WINDOW_MS).toBe(900000);
    expect(config.RATE_LIMIT_READ_MAX).toBe(120);
    expect(config.RATE_LIMIT_WRITE_MAX).toBe(30);
    expect(config.CORS_ORIGINS).toBe('http://localhost:3000');
    expect(config.corsOrigins).toEqual(['http://localhost:3000']);
  });

  it('coerces numeric/boolean values and splits CORS origins', () => {
    const config = loadConfig({
      ...validEnv,
      PORT: '4102',
      TRUST_PROXY: 'true',
      RATE_LIMIT_ENABLED: 'false',
      REDIS_PORT: '6380',
      RATE_LIMIT_READ_MAX: '10',
      CORS_ORIGINS: 'http://localhost:3000, http://localhost:5173 ',
    });

    expect(config.PORT).toBe(4102);
    expect(config.TRUST_PROXY).toBe(true);
    expect(config.RATE_LIMIT_ENABLED).toBe(false);
    expect(config.REDIS_PORT).toBe(6380);
    expect(config.RATE_LIMIT_READ_MAX).toBe(10);
    expect(config.corsOrigins).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  });

  it('requires DATABASE_URL, JWT_SECRET and REDIS_PASSWORD without echoing secrets', () => {
    const { DATABASE_URL: _db, ...withoutDb } = validEnv;
    expect(() => loadConfig(withoutDb)).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...validEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    const shortSecret = 'too-short-secret';
    let message = '';
    try {
      loadConfig({ ...validEnv, JWT_SECRET: shortSecret });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toContain('JWT_SECRET');
    expect(message).not.toContain(shortSecret);
    expect(() => loadConfig({ ...validEnv, REDIS_PASSWORD: '' })).toThrow(/REDIS_PASSWORD/);
  });

  it('only allows the service-owned database name (user_db in dev/prod, exact user_db_test in test)', () => {
    expect(() =>
      loadConfig({ ...validEnv, DATABASE_URL: 'postgresql://x:y@localhost:5436/auth_db' }),
    ).toThrow(/user_db/);
    expect(() =>
      loadConfig({ ...validEnv, DATABASE_URL: 'postgresql://x:y@localhost:5436/user_db_test' }),
    ).toThrow(/user_db/);
    expect(() =>
      loadConfig({
        ...validEnv,
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://x:y@localhost:5436/user_db',
      }),
    ).toThrow(/user_db_test/);
    expect(() =>
      loadConfig({
        ...validEnv,
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://x:y@localhost:5436/user_db_test?schema=public',
      }),
    ).not.toThrow();
    expect(() =>
      loadConfig({
        ...validEnv,
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://x:y@localhost:5436/auth_db_test',
      }),
    ).toThrow(/user_db/);
  });

  it('rejects invalid connection strings, ports, limits and booleans', () => {
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: 'not-a-url' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...validEnv, PORT: '0' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...validEnv, PORT: '70000' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...validEnv, REDIS_PORT: '0' })).toThrow(/REDIS_PORT/);
    expect(() => loadConfig({ ...validEnv, RATE_LIMIT_ENABLED: 'yes' })).toThrow(/RATE_LIMIT_ENABLED/);
    expect(() => loadConfig({ ...validEnv, RATE_LIMIT_READ_MAX: '0' })).toThrow(/RATE_LIMIT_READ_MAX/);
    expect(() => loadConfig({ ...validEnv, TRUST_PROXY: '1' })).toThrow(/TRUST_PROXY/);
  });
});

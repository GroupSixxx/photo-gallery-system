import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

const validEnv: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgresql://auth_service:secret@localhost:5436/auth_db?schema=public',
  JWT_SECRET: 'test-secret-that-is-longer-than-thirty-two-characters',
  SMTP_HOST: '127.0.0.1',
  EMAIL_FROM: 'Photo Gallery <no-reply@photo-gallery.local>',
  APP_BASE_URL: 'http://localhost:3000',
  REDIS_PASSWORD: 'redis-secret',
  RABBITMQ_URL: 'amqp://user:pass@localhost:5672',
};

describe('loadConfig', () => {
  it('applies documented defaults when optional variables are absent', () => {
    const config = loadConfig(validEnv);

    expect(config.NODE_ENV).toBe('development');
    expect(config.PORT).toBe(4001);
    expect(config.JWT_ISSUER).toBe('photo-gallery-auth');
    expect(config.JWT_AUDIENCE).toBe('photo-gallery-api');
    expect(config.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(config.BCRYPT_SALT_ROUNDS).toBe(12);
    expect(config.SMTP_PORT).toBe(1025);
    expect(config.SMTP_SECURE).toBe(false);
    expect(config.RATE_LIMIT_ENABLED).toBe(true);
    expect(config.TRUST_PROXY).toBe(false);
    expect(config.corsOrigins).toEqual(['http://localhost:3000']);
    expect(config.OUTBOX_MAX_ATTEMPTS).toBe(6);
    expect(config.OUTBOX_RETRY_BASE_MS).toBe(1_000);
    expect(config.OUTBOX_RETRY_MAX_MS).toBe(600_000);
    expect(config.OUTBOX_POLL_INTERVAL_MS).toBe(1_000);
    expect(config.OUTBOX_BATCH_SIZE).toBe(10);
    expect(config.OUTBOX_CONFIRM_TIMEOUT_MS).toBe(10_000);
    expect(config.OUTBOX_CLAIM_LEASE_MS).toBe(30_000);
    expect(config.OUTBOX_RETENTION_DAYS).toBe(7);
    expect(config.INTERNAL_SERVICE_TOKEN).toBeUndefined();
  });

  it('accepts an optional internal service token and rejects short values', () => {
    const token = 'internal-service-token-at-least-32-characters';
    expect(loadConfig({ ...validEnv, INTERNAL_SERVICE_TOKEN: token }).INTERNAL_SERVICE_TOKEN).toBe(
      token,
    );
    expect(() => loadConfig({ ...validEnv, INTERNAL_SERVICE_TOKEN: 'short' })).toThrow(
      /INTERNAL_SERVICE_TOKEN/,
    );
  });

  it('coerces numeric and boolean strings and splits CORS origins', () => {
    const config = loadConfig({
      ...validEnv,
      PORT: '4100',
      BCRYPT_SALT_ROUNDS: '10',
      RATE_LIMIT_ENABLED: 'false',
      TRUST_PROXY: 'true',
      SMTP_SECURE: 'true',
      CORS_ORIGINS: 'http://localhost:3000, http://localhost:5173 ',
    });

    expect(config.PORT).toBe(4100);
    expect(config.BCRYPT_SALT_ROUNDS).toBe(10);
    expect(config.RATE_LIMIT_ENABLED).toBe(false);
    expect(config.TRUST_PROXY).toBe(true);
    expect(config.SMTP_SECURE).toBe(true);
    expect(config.corsOrigins).toEqual(['http://localhost:3000', 'http://localhost:5173']);
  });

  it('fails clearly when a required variable is missing, naming only the variable', () => {
    const { DATABASE_URL: _omit, ...withoutDatabase } = validEnv;
    expect(() => loadConfig(withoutDatabase)).toThrow(/DATABASE_URL/);
  });

  it('rejects a short JWT secret without echoing the secret value', () => {
    const shortSecret = 'too-short-secret';
    let message = '';
    try {
      loadConfig({ ...validEnv, JWT_SECRET: shortSecret });
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }

    expect(message).toContain('JWT_SECRET');
    expect(message).not.toContain(shortSecret);
  });

  it('rejects invalid connection strings, URLs and ranges', () => {
    expect(() => loadConfig({ ...validEnv, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...validEnv, RABBITMQ_URL: 'http://x' })).toThrow(/RABBITMQ_URL/);
    expect(() => loadConfig({ ...validEnv, APP_BASE_URL: 'not-a-url' })).toThrow(/APP_BASE_URL/);
    expect(() => loadConfig({ ...validEnv, BCRYPT_SALT_ROUNDS: '3' })).toThrow(/BCRYPT_SALT_ROUNDS/);
    expect(() => loadConfig({ ...validEnv, RATE_LIMIT_ENABLED: 'yes' })).toThrow(/RATE_LIMIT_ENABLED/);
    expect(() => loadConfig({ ...validEnv, OUTBOX_BATCH_SIZE: '0' })).toThrow(/OUTBOX_BATCH_SIZE/);
    expect(() =>
      loadConfig({ ...validEnv, OUTBOX_RETRY_BASE_MS: '5000', OUTBOX_RETRY_MAX_MS: '1000' }),
    ).toThrow(/OUTBOX_RETRY_MAX_MS/);
    expect(() =>
      loadConfig({
        ...validEnv,
        OUTBOX_CLAIM_LEASE_MS: '1000',
        OUTBOX_CONFIRM_TIMEOUT_MS: '1000',
      }),
    ).toThrow(/OUTBOX_CLAIM_LEASE_MS/);
  });
});

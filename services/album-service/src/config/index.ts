import { z } from 'zod';

/**
 * Environment configuration for the Album Service.
 *
 * All required values are validated once at startup so a misconfigured service
 * fails immediately with a clear message instead of failing on the first
 * request. Secrets are never logged; validation errors only mention the
 * variable name and the rule that failed (never the value).
 */

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

/** Extract the path component database name from a PostgreSQL URL. */
function databaseNameFromUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    const path = parsed.pathname.replace(/^\//, '');
    if (!path || path.includes('/')) {
      return null;
    }
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

const configSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4003),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    TRUST_PROXY: booleanString('false'),

    // PostgreSQL connection string for the album_db database owned by this service.
    DATABASE_URL: z
      .string()
      .min(1, 'DATABASE_URL is required')
      .refine(
        (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
        'DATABASE_URL must be a PostgreSQL connection string',
      ),

    // JWT access-token verification. The current Auth Service signs HS256
    // tokens with a shared secret; D-22 tracks the asymmetric migration.
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('photo-gallery-auth'),
    JWT_AUDIENCE: z.string().min(1).default('photo-gallery-api'),

    // Redis is used for distributed rate limiting.
    REDIS_HOST: z.string().min(1).default('redis'),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    REDIS_PASSWORD: z.string().min(1, 'REDIS_PASSWORD is required'),
    // Service-specific namespace so Album Service rate-limit keys never collide
    // with other services sharing the same Redis instance.
    ALBUM_SERVICE_REDIS_KEY_PREFIX: z.string().min(1).default('album-service'),

    // Rate limiting (per client IP unless noted). Disable only in automated tests.
    RATE_LIMIT_ENABLED: booleanString('true'),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
    RATE_LIMIT_READ_MAX: z.coerce.number().int().positive().default(120),
    RATE_LIMIT_WRITE_MAX: z.coerce.number().int().positive().default(30),

    // Comma-separated list of allowed browser origins.
    CORS_ORIGINS: z.string().default('http://localhost:3000'),

    // RabbitMQ domain-event publisher and media.deleted consumer. One shared
    // application account is used temporarily (D-17 remains unresolved).
    RABBITMQ_URL: z
      .string()
      .min(1, 'RABBITMQ_URL is required')
      .refine((value) => /^amqps?:\/\//.test(value), {
        message: 'RABBITMQ_URL must start with amqp:// or amqps://',
      }),
    RABBITMQ_EXCHANGE: z.string().min(1).default('album.events'),

    // Incoming consumer reliability settings (existing retry/DLQ convention).
    CONSUMER_PREFETCH: z.coerce.number().int().min(1).max(50).default(10),
    CONSUMER_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(5),
    CONSUMER_RETRY_BASE_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
    CONSUMER_RETRY_MAX_MS: z.coerce.number().int().min(500).max(3_600_000).default(600_000),

    // Transactional outbox dispatcher (same tunables as Auth/Media services).
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
    OUTBOX_RETRY_BASE_MS: z.coerce.number().int().min(50).max(60_000).default(1000),
    OUTBOX_RETRY_MAX_MS: z.coerce.number().int().min(100).max(3_600_000).default(600_000),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    OUTBOX_CONFIRM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    OUTBOX_CLAIM_LEASE_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
    OUTBOX_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),

    // Internal Media Service lookup used before adding membership.
    MEDIA_SERVICE_URL: z.url().default('http://media-service:4004'),
    MEDIA_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),

    // Optional Sharing Service permission lookup (D-07 / D-13). When unset,
    // Album Service stays strictly owner-only (fail closed).
    SHARING_SERVICE_URL: z.url().optional(),
    SHARING_SERVICE_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5_000),

    // Shared internal service-to-service token (D-16 v1 baseline).
    // Required for anonymous share-token checks against Sharing Service and
    // for internal membership lookups from Media Service.
    INTERNAL_SERVICE_TOKEN: z.string().min(32).optional(),
  })
  .superRefine((data, ctx) => {
    const databaseName = databaseNameFromUrl(data.DATABASE_URL);
    const expectedDatabase = data.NODE_ENV === 'test' ? 'album_db_test' : 'album_db';

    if (databaseName !== expectedDatabase) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: `DATABASE_URL must target the ${expectedDatabase} database`,
      });
    }
  });

export type RawConfig = z.infer<typeof configSchema>;

export interface AppConfig extends RawConfig {
  corsOrigins: string[];
}

/**
 * Validate and normalize an environment object.
 *
 * Exported separately from the module-level `config` singleton so unit tests
 * can assert failure modes without mutating the real process environment.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const normalizedEnv: NodeJS.ProcessEnv = { ...env };
  if (!normalizedEnv.SHARING_SERVICE_URL?.trim()) {
    delete normalizedEnv.SHARING_SERVICE_URL;
  }
  if (!normalizedEnv.INTERNAL_SERVICE_TOKEN?.trim()) {
    delete normalizedEnv.INTERNAL_SERVICE_TOKEN;
  }

  const parsed = configSchema.safeParse(normalizedEnv);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid Album Service configuration: ${details}`);
  }

  return {
    ...parsed.data,
    corsOrigins: parsed.data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  };
}

export const config: AppConfig = loadConfig();

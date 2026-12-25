import { z } from 'zod';

/**
 * Environment configuration for the Authentication Service.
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

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TRUST_PROXY: booleanString('false'),

  // PostgreSQL connection string for the auth_db database owned by this service.
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine(
      (value) => value.startsWith('postgresql://') || value.startsWith('postgres://'),
      'DATABASE_URL must be a PostgreSQL connection string',
    ),

  // JWT access-token settings. HS256 requires a secret with enough entropy;
  // 32 characters is the minimum accepted length (RFC 7518 §3.2 for HS256).
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('photo-gallery-auth'),
  JWT_AUDIENCE: z.string().min(1).default('photo-gallery-api'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24 * 30),

  // Password hashing. bcrypt cost factor 12 is a sensible local/production
  // balance; tests lower it to keep the suite fast.
  BCRYPT_SALT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  EMAIL_VERIFICATION_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60 * 24),
  PASSWORD_RESET_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(60 * 60),

  // Local Mailpit SMTP. Hostname is overridden to `mailpit` inside Compose.
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive().default(1025),
  SMTP_SECURE: booleanString('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  EMAIL_FROM: z.string().min(1),
  APP_BASE_URL: z.url('APP_BASE_URL must be a valid URL'),

  // Redis is used for distributed rate limiting.
  REDIS_HOST: z.string().min(1).default('redis'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().min(1, 'REDIS_PASSWORD is required'),
  REDIS_KEY_PREFIX: z.string().min(1).default('auth-service'),

  // RabbitMQ domain event publishing.
  RABBITMQ_URL: z
    .string()
    .min(1, 'RABBITMQ_URL is required')
    .refine(
      (value) => value.startsWith('amqp://') || value.startsWith('amqps://'),
      'RABBITMQ_URL must be an AMQP connection string',
    ),
  RABBITMQ_EXCHANGE: z.string().min(1).default('auth.events'),

  // Transactional outbox dispatcher. Defaults are intentionally conservative
  // for the low-volume auth event stream; all values are operator-tunable.
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(100).default(6),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().positive().default(1000),
  OUTBOX_RETRY_MAX_MS: z.coerce.number().int().positive().default(600_000),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(10),
  OUTBOX_CONFIRM_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  OUTBOX_CLAIM_LEASE_MS: z.coerce.number().int().positive().default(30_000),
  OUTBOX_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(7),

  // Rate limiting (per client IP unless noted). Disable only in automated tests.
  RATE_LIMIT_ENABLED: booleanString('true'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_REGISTER_MAX: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_REFRESH_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_PASSWORD_RESET_MAX: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_VERIFICATION_MAX: z.coerce.number().int().positive().default(10),

  // Comma-separated list of allowed browser origins.
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  // Optional shared internal service token for internal-only lookups (D-16 v1 baseline).
  // When unset, internal endpoints fail closed with 503 SERVICE_UNAVAILABLE.
  INTERNAL_SERVICE_TOKEN: z
    .string()
    .min(32, 'INTERNAL_SERVICE_TOKEN must be at least 32 characters')
    .optional(),
}).superRefine((data, ctx) => {
  if (data.OUTBOX_RETRY_MAX_MS < data.OUTBOX_RETRY_BASE_MS) {
    ctx.addIssue({
      code: 'custom',
      path: ['OUTBOX_RETRY_MAX_MS'],
      message: 'OUTBOX_RETRY_MAX_MS must be greater than or equal to OUTBOX_RETRY_BASE_MS',
    });
  }
  // A lease shorter than the confirm wait could let another dispatcher reclaim
  // and republish while the first one is still waiting for a broker confirm.
  if (data.OUTBOX_CLAIM_LEASE_MS <= data.OUTBOX_CONFIRM_TIMEOUT_MS) {
    ctx.addIssue({
      code: 'custom',
      path: ['OUTBOX_CLAIM_LEASE_MS'],
      message: 'OUTBOX_CLAIM_LEASE_MS must be greater than OUTBOX_CONFIRM_TIMEOUT_MS',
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
  const parsed = configSchema.safeParse(env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid Authentication Service configuration: ${details}`);
  }

  return {
    ...parsed.data,
    corsOrigins: parsed.data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  };
}

export const config: AppConfig = loadConfig();

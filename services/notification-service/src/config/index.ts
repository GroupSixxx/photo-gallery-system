import { z } from 'zod';

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4007),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TRUST_PROXY: booleanString('false'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1).refine((u) => u.startsWith('postgres'), {
    message: 'DATABASE_URL must be a PostgreSQL connection string',
  }),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('photo-gallery-auth'),
  JWT_AUDIENCE: z.string().min(1).default('photo-gallery-api'),

  // System-initiated lookup auth (D-16 v1 baseline) for User Service contact resolution.
  USER_SERVICE_URL: z.url().optional(),
  INTERNAL_SERVICE_TOKEN: z.string().min(32).optional(),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(5_000),

  // Mailpit local SMTP configuration.
  SMTP_HOST: z.string().min(1).default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
  SMTP_SECURE: booleanString('false'),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  EMAIL_FROM: z.string().min(1).default('Photo Gallery <no-reply@photo-gallery.local>'),

  // RabbitMQ domain event consumer + notification.events publisher.
  RABBITMQ_URL: z.string().min(1).refine((u) => /^amqps?:\/\//.test(u), {
    message: 'RABBITMQ_URL must start with amqp:// or amqps://',
  }),
  RABBITMQ_NOTIFICATION_EXCHANGE: z.string().min(1).default('notification.events'),
  CONSUMER_PREFETCH: z.coerce.number().int().min(1).max(50).default(5),
  CONSUMER_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(5),
  CONSUMER_RETRY_BASE_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  CONSUMER_RETRY_MAX_MS: z.coerce.number().int().min(500).max(3_600_000).default(600_000),
});

export type NotificationConfig = z.infer<typeof envSchema> & {
  corsOriginsList: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NotificationConfig {
  const normalized: NodeJS.ProcessEnv = { ...env };
  if (!normalized.USER_SERVICE_URL?.trim()) {
    delete normalized.USER_SERVICE_URL;
  }
  if (!normalized.INTERNAL_SERVICE_TOKEN?.trim()) {
    delete normalized.INTERNAL_SERVICE_TOKEN;
  }
  const parsed = envSchema.safeParse(normalized);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return {
    ...parsed.data,
    corsOriginsList: parsed.data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  };
}

export const config: NotificationConfig = loadConfig();

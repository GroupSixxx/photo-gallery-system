import { z } from 'zod';

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4004),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TRUST_PROXY: booleanString('false'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1).refine((u) => u.startsWith('postgres'), {
    message: 'DATABASE_URL must be a PostgreSQL connection string',
  }),

  // JWT verification (matches auth-service HS256 baseline; see D-22 for future asymmetric migration).
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('photo-gallery-auth'),
  JWT_AUDIENCE: z.string().min(1).default('photo-gallery-api'),

  // Internal service-to-service token for Worker -> Media callbacks (D-16 v1 local baseline).
  INTERNAL_CALLBACK_TOKEN: z
    .string()
    .min(32, 'INTERNAL_CALLBACK_TOKEN must be at least 32 characters'),

  // Shared internal service-to-service token for /internal/v1/* calls to Sharing & Album services.
  INTERNAL_SERVICE_TOKEN: z.string().min(32).optional(),

  // Optional internal REST base URLs (feature-flagged behind clean interfaces).
  ALBUM_SERVICE_URL: z.url().optional(),
  SHARING_SERVICE_URL: z.url().optional(),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),

  // MinIO / S3-compatible object storage (private bucket, path-style).
  MINIO_ENDPOINT: z.url().default('http://127.0.0.1:9000'),
  MINIO_REGION: z.string().min(1).default('us-east-1'),
  MINIO_BUCKET: z.string().min(3).max(63).default('photo-gallery'),
  MINIO_ACCESS_KEY: z.string().min(1),
  MINIO_SECRET_KEY: z.string().min(8),

  // Upload constraints (D-09 confirmed defaults).
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(100 * 1024 * 1024).default(20 * 1024 * 1024),
  MAX_IMAGE_WIDTH: z.coerce.number().int().min(16).max(50000).default(12000),
  MAX_IMAGE_HEIGHT: z.coerce.number().int().min(16).max(50000).default(12000),
  MAX_IMAGE_PIXELS: z.coerce.number().int().min(256).max(200_000_000).default(64_000_000),

  // RabbitMQ domain-event publisher.
  RABBITMQ_URL: z.string().min(1).refine((u) => /^amqps?:\/\//.test(u), {
    message: 'RABBITMQ_URL must start with amqp:// or amqps://',
  }),
  RABBITMQ_EXCHANGE: z.string().min(1).default('media.events'),

  // Transactional outbox dispatcher (same tunables as auth-service).
  OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  OUTBOX_RETRY_BASE_MS: z.coerce.number().int().min(50).max(60_000).default(1000),
  OUTBOX_RETRY_MAX_MS: z.coerce.number().int().min(100).max(3_600_000).default(600_000),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  OUTBOX_CONFIRM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  OUTBOX_CLAIM_LEASE_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),
  OUTBOX_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
});

export type AppConfig = z.infer<typeof envSchema> & {
  corsOriginsList: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const normalizedEnv: NodeJS.ProcessEnv = { ...env };
  if (!normalizedEnv.ALBUM_SERVICE_URL?.trim()) {
    delete normalizedEnv.ALBUM_SERVICE_URL;
  }
  if (!normalizedEnv.SHARING_SERVICE_URL?.trim()) {
    delete normalizedEnv.SHARING_SERVICE_URL;
  }
  if (!normalizedEnv.INTERNAL_SERVICE_TOKEN?.trim()) {
    delete normalizedEnv.INTERNAL_SERVICE_TOKEN;
  }

  const parsed = envSchema.safeParse(normalizedEnv);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const corsOriginsList = parsed.data.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return {
    ...parsed.data,
    corsOriginsList,
  };
}

export const config: AppConfig = loadConfig();

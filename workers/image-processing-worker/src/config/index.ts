import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // RabbitMQ primary work queue (D-10: no redundant BullMQ dual queue in v1).
  RABBITMQ_URL: z.string().min(1).refine((u) => /^amqps?:\/\//.test(u), {
    message: 'RABBITMQ_URL must start with amqp:// or amqps://',
  }),
  RABBITMQ_MEDIA_EXCHANGE: z.string().min(1).default('media.events'),
  RABBITMQ_QUEUE: z.string().min(1).default('q.image-processing-worker.media-events'),
  WORKER_PREFETCH: z.coerce.number().int().min(1).max(20).default(2),

  // Retry & DLQ policy (D-06 draft baseline: up to 5 retries after initial delivery).
  WORKER_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(5),
  WORKER_RETRY_BASE_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  WORKER_RETRY_MAX_MS: z.coerce.number().int().min(500).max(3_600_000).default(600_000),

  // MinIO least-privilege worker credentials (read originals/*, write variants/*).
  MINIO_ENDPOINT: z.url().default('http://127.0.0.1:9000'),
  MINIO_REGION: z.string().min(1).default('us-east-1'),
  MINIO_BUCKET: z.string().min(3).max(63).default('photo-gallery'),
  MINIO_ACCESS_KEY: z.string().min(1),
  MINIO_SECRET_KEY: z.string().min(8),

  // Authenticated internal callback to Media Service (D-16 v1 local baseline).
  MEDIA_SERVICE_URL: z.url().default('http://127.0.0.1:4004'),
  INTERNAL_CALLBACK_TOKEN: z
    .string()
    .min(32, 'INTERNAL_CALLBACK_TOKEN must be at least 32 characters'),
  CALLBACK_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(10_000),

  // Sharp resource limits and derivative specs (D-09 / D-10 confirmed defaults).
  MAX_IMAGE_BYTES: z.coerce.number().int().min(1024).max(100 * 1024 * 1024).default(20 * 1024 * 1024),
  MAX_IMAGE_PIXELS: z.coerce.number().int().min(256).max(200_000_000).default(64_000_000),
  THUMBNAIL_MAX_EDGE: z.coerce.number().int().min(32).max(2048).default(320),
  THUMBNAIL_QUALITY: z.coerce.number().int().min(30).max(100).default(80),
  DISPLAY_MAX_EDGE: z.coerce.number().int().min(256).max(4096).default(1600),
  DISPLAY_QUALITY: z.coerce.number().int().min(30).max(100).default(82),
});

export type WorkerConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid worker environment configuration: ${details}`);
  }
  return parsed.data;
}

export const config: WorkerConfig = loadConfig();

import { z } from 'zod';

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4008),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TRUST_PROXY: booleanString('false'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  DATABASE_URL: z.string().min(1).refine((u) => u.startsWith('postgres'), {
    message: 'DATABASE_URL must be a PostgreSQL connection string',
  }),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().min(1).default('photo-gallery-auth'),
  JWT_AUDIENCE: z.string().min(1).default('photo-gallery-api'),

  RABBITMQ_URL: z.string().min(1).refine((u) => /^amqps?:\/\//.test(u), {
    message: 'RABBITMQ_URL must start with amqp:// or amqps://',
  }),
  CONSUMER_PREFETCH: z.coerce.number().int().min(1).max(50).default(10),
  CONSUMER_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(5),
  CONSUMER_RETRY_BASE_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  CONSUMER_RETRY_MAX_MS: z.coerce.number().int().min(500).max(3_600_000).default(600_000),
});

export type ReportingConfig = z.infer<typeof envSchema> & {
  corsOriginsList: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ReportingConfig {
  const parsed = envSchema.safeParse(env);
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

export const config: ReportingConfig = loadConfig();

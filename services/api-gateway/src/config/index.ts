import { z } from 'zod';

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  TRUST_PROXY: booleanString('true'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),

  // Limits and timeouts
  DEFAULT_BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(1 * 1024 * 1024),
  UPLOAD_BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(100 * 1024 * 1024).default(25 * 1024 * 1024),
  UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(15_000),
  HEALTH_CHECK_TIMEOUT_MS: z.coerce.number().int().min(200).max(10_000).default(3_000),

  // Route enablement flags (PROGRESS.md rule: only enable operational services).
  ENABLE_AUTH_ROUTE: booleanString('true'),
  AUTH_SERVICE_URL: z.url().default('http://auth-service:4001'),

  ENABLE_USER_ROUTE: booleanString('false'),
  USER_SERVICE_URL: z.url().default('http://user-service:4002'),

  ENABLE_ALBUM_ROUTE: booleanString('false'),
  ALBUM_SERVICE_URL: z.url().default('http://album-service:4003'),

  ENABLE_MEDIA_ROUTE: booleanString('false'),
  MEDIA_SERVICE_URL: z.url().default('http://media-service:4004'),

  ENABLE_COMMENT_ROUTE: booleanString('false'),
  COMMENT_SERVICE_URL: z.url().default('http://comment-service:4005'),

  ENABLE_SHARING_ROUTE: booleanString('false'),
  SHARING_SERVICE_URL: z.url().default('http://sharing-service:4006'),

  ENABLE_NOTIFICATION_ROUTE: booleanString('false'),
  NOTIFICATION_SERVICE_URL: z.url().default('http://notification-service:4007'),

  ENABLE_REPORTING_ROUTE: booleanString('false'),
  REPORTING_SERVICE_URL: z.url().default('http://reporting-service:4008'),
});

export type GatewayConfig = z.infer<typeof envSchema> & {
  corsOriginsList: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid gateway environment configuration: ${details}`);
  }
  return {
    ...parsed.data,
    corsOriginsList: parsed.data.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  };
}

export const config: GatewayConfig = loadConfig();

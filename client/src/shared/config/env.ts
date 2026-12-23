import { z } from 'zod';

const envSchema = z.object({
  VITE_API_BASE_URL: z.string().trim().min(1).default('/api/v1'),
  VITE_APP_NAME: z.string().trim().min(1).default('Photo Gallery'),
});

const parsedEnv = envSchema.safeParse(import.meta.env);

if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid frontend environment configuration: ${details}`);
}

function normalizeBaseUrl(value: string): string {
  return value.replace(/\/+$/, '');
}

export const env = Object.freeze({
  apiBaseUrl: normalizeBaseUrl(parsedEnv.data.VITE_API_BASE_URL),
  appName: parsedEnv.data.VITE_APP_NAME,
});

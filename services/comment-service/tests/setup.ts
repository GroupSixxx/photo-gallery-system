import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Test environment bootstrap.
 *
 * Loads services/comment-service/.env.test (git-ignored, copied from
 * .env.test.example). Tests refuse to run unless:
 * - NODE_ENV is exactly `test`;
 * - the PostgreSQL database is exactly `comment_db_test`;
 * - a dedicated Redis key prefix containing "test" is configured;
 * - all configured RabbitMQ exchanges are test-only exchange names.
 */
dotenv.config({ path: path.resolve(process.cwd(), '.env.test'), quiet: true });

const requiredVariables = [
  'DATABASE_URL',
  'JWT_SECRET',
  'REDIS_PASSWORD',
  'COMMENT_SERVICE_REDIS_KEY_PREFIX',
  'RABBITMQ_URL',
  'ALBUM_SERVICE_URL',
  'MEDIA_SERVICE_URL',
];
const missing = requiredVariables.filter((name) => !process.env[name]);

if (missing.length > 0) {
  throw new Error(
    `Missing test environment variable(s): ${missing.join(', ')}. ` +
      'Copy services/comment-service/.env.test.example to services/comment-service/.env.test and fill in local values.',
  );
}

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Tests must run with NODE_ENV=test in services/comment-service/.env.test.');
}

let databaseName: string | null = null;
try {
  const parsed = new URL(process.env.DATABASE_URL as string);
  if (parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:') {
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) || null;
  }
} catch {
  databaseName = null;
}

if (databaseName !== 'comment_db_test') {
  throw new Error(
    'Tests must use the isolated comment_db_test database (exact name). Check DATABASE_URL in services/comment-service/.env.test.',
  );
}

const redisPrefix = process.env.COMMENT_SERVICE_REDIS_KEY_PREFIX as string;
if (redisPrefix === 'comment-service' || !redisPrefix.includes('test')) {
  throw new Error(
    'COMMENT_SERVICE_REDIS_KEY_PREFIX must be a dedicated test-only prefix containing "test".',
  );
}

for (const envName of ['RABBITMQ_EXCHANGE', 'ALBUM_EVENTS_EXCHANGE', 'MEDIA_EVENTS_EXCHANGE'] as const) {
  const exchange = process.env[envName] ?? '';
  if (!exchange.includes('test')) {
    throw new Error(
      `${envName} must be a test-only exchange name containing "test" for the test suite.`,
    );
  }
}

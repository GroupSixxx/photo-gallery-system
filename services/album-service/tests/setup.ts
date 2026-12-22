import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Test environment bootstrap.
 *
 * Loads services/album-service/.env.test (git-ignored, copied from
 * .env.test.example). Tests refuse to run unless:
 * - NODE_ENV is exactly `test`;
 * - the PostgreSQL database is exactly `album_db_test`;
 * - a dedicated dedicated Redis key prefix is configured;
 * - the configured RabbitMQ exchange is a test-only exchange name.
 */
dotenv.config({ path: path.resolve(process.cwd(), '.env.test'), quiet: true });

const requiredVariables = [
  'DATABASE_URL',
  'JWT_SECRET',
  'REDIS_PASSWORD',
  'ALBUM_SERVICE_REDIS_KEY_PREFIX',
  'RABBITMQ_URL',
  'MEDIA_SERVICE_URL',
];
const missing = requiredVariables.filter((name) => !process.env[name]);

if (missing.length > 0) {
  throw new Error(
    `Missing test environment variable(s): ${missing.join(', ')}. ` +
      'Copy services/album-service/.env.test.example to services/album-service/.env.test and fill in local values.',
  );
}

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Tests must run with NODE_ENV=test in services/album-service/.env.test.');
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

if (databaseName !== 'album_db_test') {
  throw new Error(
    'Tests must use the isolated album_db_test database (exact name). Check DATABASE_URL in services/album-service/.env.test.',
  );
}

const redisPrefix = process.env.ALBUM_SERVICE_REDIS_KEY_PREFIX as string;
if (redisPrefix === 'album-service' || !redisPrefix.includes('test')) {
  throw new Error(
    'ALBUM_SERVICE_REDIS_KEY_PREFIX must be a dedicated test-only prefix containing "test".',
  );
}

const exchange = process.env.RABBITMQ_EXCHANGE ?? '';
if (!exchange.includes('test')) {
  throw new Error(
    'RABBITMQ_EXCHANGE must be a test-only exchange name containing "test" for the test suite.',
  );
}

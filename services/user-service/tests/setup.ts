import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Test environment bootstrap.
 *
 * Loads services/user-service/.env.test (git-ignored, copied from
 * .env.test.example). Tests refuse to run unless the configured PostgreSQL
 * database is exactly `user_db_test` so the development `user_db`, `auth_db`
 * and `auth_db_test` can never be touched by this suite.
 */
dotenv.config({ path: path.resolve(process.cwd(), '.env.test'), quiet: true });

const requiredVariables = ['DATABASE_URL', 'JWT_SECRET', 'REDIS_PASSWORD', 'RABBITMQ_URL'];
const missing = requiredVariables.filter((name) => !process.env[name]);

if (missing.length > 0) {
  throw new Error(
    `Missing test environment variable(s): ${missing.join(', ')}. ` +
      'Copy services/user-service/.env.test.example to services/user-service/.env.test and fill in local values.',
  );
}

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Tests must run with NODE_ENV=test in services/user-service/.env.test.');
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

if (databaseName !== 'user_db_test') {
  throw new Error(
    'Tests must use the isolated user_db_test database (exact name). Check DATABASE_URL in services/user-service/.env.test.',
  );
}

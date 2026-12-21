import path from 'node:path';
import dotenv from 'dotenv';

/**
 * Test environment bootstrap.
 *
 * Loads services/auth-service/.env.test (git-ignored, copied from
 * .env.test.example). Tests refuse to run against anything other than the
 * isolated `auth_db_test` database so the development `auth_db` can never be
 * truncated by the test suite.
 */
dotenv.config({ path: path.resolve(process.cwd(), '.env.test'), quiet: true });

const requiredVariables = ['DATABASE_URL', 'JWT_SECRET', 'REDIS_PASSWORD', 'RABBITMQ_URL'];
const missing = requiredVariables.filter((name) => !process.env[name]);

if (missing.length > 0) {
  throw new Error(
    `Missing test environment variable(s): ${missing.join(', ')}. ` +
      'Copy services/auth-service/.env.test.example to services/auth-service/.env.test and fill in local values.',
  );
}

if (!process.env.DATABASE_URL?.includes('auth_db_test')) {
  throw new Error(
    'Tests must use the isolated auth_db_test database. Check DATABASE_URL in services/auth-service/.env.test.',
  );
}

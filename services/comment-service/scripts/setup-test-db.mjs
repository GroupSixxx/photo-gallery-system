/**
 * Create the isolated `comment_db_test` database used by integration tests.
 *
 * Uses PostgreSQL administrator credentials from the repository-root .env (or
 * process environment) because the `comment_service` role deliberately has no
 * CREATEDB privilege. The test database is owned by `comment_service` with
 * PUBLIC access revoked.
 *
 * Safety: this script only ever targets the exact database name
 * `comment_db_test`. It refuses to run if configured otherwise and never drops,
 * truncates, or resets any database. Idempotent and safe to re-run.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const serviceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Test settings first, then root .env for shared/admin credentials. dotenv
// does not override values that are already present.
dotenv.config({ path: path.resolve(serviceRoot, '.env.test'), quiet: true });
dotenv.config({ path: path.resolve(serviceRoot, '../../.env'), quiet: true });

const REQUIRED_TEST_DB = 'comment_db_test';
const testDbName = process.env.TEST_DB_NAME ?? REQUIRED_TEST_DB;

if (testDbName !== REQUIRED_TEST_DB) {
  console.error(
    `Refusing to set up test database '${testDbName}': only exact '${REQUIRED_TEST_DB}' is allowed.`,
  );
  process.exit(1);
}

if (process.env.DATABASE_URL) {
  let configuredDb = null;
  try {
    const parsed = new URL(process.env.DATABASE_URL);
    configuredDb = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')) || null;
  } catch {
    configuredDb = null;
  }
  if (configuredDb !== REQUIRED_TEST_DB) {
    console.error(
      `Refusing to run: DATABASE_URL must target the exact '${REQUIRED_TEST_DB}' database.`,
    );
    process.exit(1);
  }
}

const adminUser = process.env.POSTGRES_ADMIN_USER;
const adminPassword = process.env.POSTGRES_ADMIN_PASSWORD;
const hostPort = process.env.POSTGRES_HOST_PORT ?? '5436';
const testDbUser = process.env.COMMENT_DB_USER ?? 'comment_service';

if (!adminUser || !adminPassword) {
  console.error('POSTGRES_ADMIN_USER / POSTGRES_ADMIN_PASSWORD are required in the root .env.');
  process.exit(1);
}

// Identifiers are interpolated into DDL, so restrict them to safe characters.
const identifier = /^[a-z_][a-z0-9_]*$/;
if (!identifier.test(testDbName) || !identifier.test(testDbUser)) {
  console.error('TEST_DB_NAME and COMMENT_DB_USER must be simple lower-case SQL identifiers.');
  process.exit(1);
}

const adminUrl = `postgresql://${encodeURIComponent(adminUser)}:${encodeURIComponent(adminPassword)}@127.0.0.1:${hostPort}/postgres?schema=public`;
const prisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });

try {
  const existing = await prisma.$queryRawUnsafe(
    `SELECT datname FROM pg_database WHERE datname = '${REQUIRED_TEST_DB}'`,
  );

  if (existing.length === 0) {
    await prisma.$executeRawUnsafe(
      `CREATE DATABASE "${REQUIRED_TEST_DB}" OWNER "${testDbUser}"`,
    );
    console.log(`Created test database '${REQUIRED_TEST_DB}' owned by '${testDbUser}'.`);
  } else {
    console.log(`Test database '${REQUIRED_TEST_DB}' already exists.`);
  }

  await prisma.$executeRawUnsafe(
    `ALTER DATABASE "${REQUIRED_TEST_DB}" OWNER TO "${testDbUser}"`,
  );
  await prisma.$executeRawUnsafe(`REVOKE ALL ON DATABASE "${REQUIRED_TEST_DB}" FROM PUBLIC`);
  await prisma.$executeRawUnsafe(
    `GRANT ALL ON DATABASE "${REQUIRED_TEST_DB}" TO "${testDbUser}"`,
  );
  console.log('Test database access is restricted to the comment service role.');
} finally {
  await prisma.$disconnect();
}

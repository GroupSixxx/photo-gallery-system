import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

const serviceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

dotenv.config({ path: path.resolve(serviceRoot, '.env.test'), quiet: true });
dotenv.config({ path: path.resolve(serviceRoot, '../../.env'), quiet: true });

const adminUser = process.env.POSTGRES_ADMIN_USER;
const adminPassword = process.env.POSTGRES_ADMIN_PASSWORD;
const hostPort = process.env.POSTGRES_HOST_PORT ?? '5436';
const testDbName = process.env.TEST_DB_NAME ?? 'notification_db_test';
const testDbUser = process.env.NOTIFICATION_DB_USER ?? 'notification_service';

if (!adminUser || !adminPassword) {
  console.error('POSTGRES_ADMIN_USER / POSTGRES_ADMIN_PASSWORD are required in the root .env.');
  process.exit(1);
}

const identifier = /^[a-z_][a-z0-9_]*$/;
if (!identifier.test(testDbName) || !identifier.test(testDbUser)) {
  console.error('TEST_DB_NAME and NOTIFICATION_DB_USER must be simple lower-case SQL identifiers.');
  process.exit(1);
}

const adminUrl = `postgresql://${encodeURIComponent(adminUser)}:${encodeURIComponent(adminPassword)}@127.0.0.1:${hostPort}/postgres?schema=public`;
const prisma = new PrismaClient({ datasources: { db: { url: adminUrl } } });

try {
  const existing = await prisma.$queryRawUnsafe(
    `SELECT datname FROM pg_database WHERE datname = '${testDbName}'`,
  );

  if (existing.length === 0) {
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${testDbName}" OWNER "${testDbUser}"`);
    console.log(`Created test database '${testDbName}' owned by '${testDbUser}'.`);
  } else {
    console.log(`Test database '${testDbName}' already exists.`);
  }

  await prisma.$executeRawUnsafe(`ALTER DATABASE "${testDbName}" OWNER TO "${testDbUser}"`);
  await prisma.$executeRawUnsafe(`REVOKE ALL ON DATABASE "${testDbName}" FROM PUBLIC`);
  await prisma.$executeRawUnsafe(`GRANT ALL ON DATABASE "${testDbName}" TO "${testDbUser}"`);
  console.log('Test database access is restricted to the notification service role.');
} finally {
  await prisma.$disconnect();
}

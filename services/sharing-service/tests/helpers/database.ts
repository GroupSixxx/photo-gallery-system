import { prisma } from '../../src/lib/prisma';

function assertIsolatedTestDatabase(): void {
  const url = process.env.DATABASE_URL ?? '';
  const parsed = new URL(url);
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  if (databaseName !== 'sharing_db_test') {
    throw new Error(`Refusing to truncate non-test database: ${databaseName}`);
  }
}

export async function resetDatabase(): Promise<void> {
  assertIsolatedTestDatabase();
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE share_access_audits, sharing_outbox_events, processed_target_events, shares RESTART IDENTITY CASCADE',
  );
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}

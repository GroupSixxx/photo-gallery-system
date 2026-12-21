import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { redis } from '../../src/lib/redis';

/**
 * Remove all rows from auth_db_test tables. Only ever called from integration
 * tests; the setup file guarantees DATABASE_URL points at auth_db_test.
 */
export async function resetAuthTestDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE auth_sessions, email_verification_tokens, password_reset_tokens, users, auth_outbox_events RESTART IDENTITY CASCADE',
  );
}

/** Remove rate-limit counters created under this test run's Redis prefix. */
export async function clearTestRedisKeys(): Promise<void> {
  const keys = await redis.keys(`${config.REDIS_KEY_PREFIX}:*`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}

/** Disconnect shared clients so Vitest can exit cleanly. */
export async function closeTestConnections(): Promise<void> {
  await prisma.$disconnect();
  redis.disconnect();
}

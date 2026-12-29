import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { redis } from '../../src/lib/redis';

/**
 * Remove all rows from user_db_test tables. Only ever called from integration
 * tests; tests/setup.ts and config validation guarantee DATABASE_URL targets
 * exactly `user_db_test`.
 */
export async function resetUserTestDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE user_preferences, profiles, auth_user_projections, processed_auth_events RESTART IDENTITY CASCADE',
  );
}

/** Remove rate-limit keys created under this test run's dedicated Redis prefix. */
export async function clearUserTestRedisKeys(): Promise<void> {
  const keys = await redis.keys(`${config.USER_SERVICE_REDIS_KEY_PREFIX}:*`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}

/** Disconnect shared clients so Vitest can exit cleanly. */
export async function closeUserTestConnections(): Promise<void> {
  await prisma.$disconnect();
  redis.disconnect();
}

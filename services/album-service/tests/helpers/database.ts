import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { redis } from '../../src/lib/redis';

/**
 * Remove all rows from album_db_test tables. Only ever called from
 * integration tests; tests/setup.ts and config validation guarantee
 * DATABASE_URL targets exactly `album_db_test`.
 */
export async function resetAlbumTestDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE album_media, albums, processed_media_events, album_outbox_events RESTART IDENTITY CASCADE',
  );
}

/** Remove rate-limit keys created under this run's dedicated Redis prefix. */
export async function clearAlbumTestRedisKeys(): Promise<void> {
  const keys = await redis.keys(`${config.ALBUM_SERVICE_REDIS_KEY_PREFIX}:*`);
  if (keys.length > 0) {
    await redis.del(...keys);
  }
}

/** Disconnect shared clients so Vitest can exit cleanly. */
export async function closeAlbumTestConnections(): Promise<void> {
  await prisma.$disconnect();
  redis.disconnect();
}

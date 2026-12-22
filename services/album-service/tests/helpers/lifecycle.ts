import { afterAll, beforeEach } from 'vitest';
import {
  clearAlbumTestRedisKeys,
  closeAlbumTestConnections,
  resetAlbumTestDatabase,
} from './database';

/**
 * Shared lifecycle for integration test suites: truncate album_db_test tables
 * and clear this service's dedicated test Redis namespace before every test,
 * then close clients so Vitest can exit cleanly.
 */
export function useIntegrationLifecycle(): void {
  beforeEach(async () => {
    await resetAlbumTestDatabase();
    await clearAlbumTestRedisKeys();
  });

  afterAll(async () => {
    await clearAlbumTestRedisKeys();
    await closeAlbumTestConnections();
  });
}

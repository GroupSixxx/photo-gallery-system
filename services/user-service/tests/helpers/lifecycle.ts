import { afterAll, beforeEach } from 'vitest';
import {
  clearUserTestRedisKeys,
  closeUserTestConnections,
  resetUserTestDatabase,
} from './database';

/**
 * Shared lifecycle for integration test suites: truncate user_db_test tables
 * and clear this service's test Redis namespace before every test, then close
 * clients so Vitest can exit cleanly.
 */
export function useIntegrationLifecycle(): void {
  beforeEach(async () => {
    await resetUserTestDatabase();
    await clearUserTestRedisKeys();
  });

  afterAll(async () => {
    await clearUserTestRedisKeys();
    await closeUserTestConnections();
  });
}

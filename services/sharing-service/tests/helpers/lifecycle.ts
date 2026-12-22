import { afterAll, beforeEach } from 'vitest';
import { disconnectDatabase, resetDatabase } from './database';

export function useIntegrationLifecycle(): void {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });
}

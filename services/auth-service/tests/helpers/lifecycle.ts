import { afterAll, beforeAll, beforeEach } from 'vitest';
import { closeEventPublisher, connectEventPublisher } from '../../src/lib/rabbitmq';
import { clearTestRedisKeys, closeTestConnections, resetAuthTestDatabase } from './database';
import { clearMailpit } from './mailpit';

/**
 * Shared lifecycle for integration test suites:
 * - connect the RabbitMQ event publisher (also makes readiness report up),
 * - truncate auth_db_test tables and clear Mailpit/Redis test keys before each test,
 * - close all clients afterwards so Vitest exits cleanly.
 */
export function useIntegrationLifecycle(): void {
  beforeAll(async () => {
    await connectEventPublisher();
  });

  beforeEach(async () => {
    await resetAuthTestDatabase();
    await clearTestRedisKeys();
    await clearMailpit();
  });

  afterAll(async () => {
    await closeEventPublisher();
    await closeTestConnections();
  });
}

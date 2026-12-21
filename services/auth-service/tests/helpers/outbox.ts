import {
  createOutboxDispatcher,
  type OutboxDispatcher,
  type OutboxDispatcherOverrides,
} from '../../src/events/outbox-dispatcher';

let activeDispatcher: OutboxDispatcher | null = null;

/**
 * Start the real outbox dispatcher against `auth_db_test` and the test
 * RabbitMQ exchange with fast polling timings. Tests that inspect published
 * events must call this explicitly because importing `app` never starts
 * background work.
 */
export function startTestOutboxDispatcher(
  overrides: OutboxDispatcherOverrides = {},
): OutboxDispatcher {
  if (activeDispatcher?.isRunning) {
    return activeDispatcher;
  }

  activeDispatcher = createOutboxDispatcher({
    ...overrides,
    settings: {
      pollIntervalMs: 50,
      retryBaseMs: 20,
      retryMaxMs: 100,
      confirmTimeoutMs: 2_000,
      claimLeaseMs: 5_000,
      batchSize: 10,
      ...overrides.settings,
    },
    workerId: overrides.workerId ?? 'auth-service-test-dispatcher',
  });
  activeDispatcher.start();
  return activeDispatcher;
}

export function getTestOutboxDispatcher(): OutboxDispatcher | null {
  return activeDispatcher;
}

export async function stopTestOutboxDispatcher(timeoutMs = 5_000): Promise<void> {
  const dispatcher = activeDispatcher;
  activeDispatcher = null;
  if (dispatcher) {
    await dispatcher.stop(timeoutMs);
  }
}

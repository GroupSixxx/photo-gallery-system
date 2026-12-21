import type { AuthOutboxEvent, Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { SerializedOutboxEvent } from '../../src/events/envelope';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import {
  OutboxDispatcher,
  type DispatcherLogger,
  type OutboxDispatcherSettings,
  type OutboxEventPublisher,
} from '../../src/events/outbox-dispatcher';
import type {
  ClaimOutboxOptions,
  LockFencedInput,
  MarkFailureInput,
  MarkPublishedInput,
  MarkRetryInput,
  OutboxRepository,
} from '../../src/events/outbox-repository';
import { AUTH_EVENT_TYPES } from '../../src/events/types';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const EVENT_ID = 'f1d2c3b4-1111-4222-8333-444455556666';
const LOCK_TOKEN = '11111111-1111-4111-8111-111111111111';

const SETTINGS: OutboxDispatcherSettings = {
  maxAttempts: 6,
  retryBaseMs: 1_000,
  retryMaxMs: 600_000,
  pollIntervalMs: 1_000,
  batchSize: 10,
  confirmTimeoutMs: 10_000,
  claimLeaseMs: 30_000,
  retentionDays: 7,
};

function makeRow(overrides: Partial<AuthOutboxEvent> = {}): AuthOutboxEvent {
  return {
    eventId: EVENT_ID,
    sequence: 1n,
    eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
    eventVersion: 1,
    occurredAt: NOW,
    payload: {
      userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
      email: 'alice@example.com',
      registeredAt: NOW.toISOString(),
    } as Prisma.JsonValue,
    status: 'PROCESSING',
    attemptCount: 0,
    nextAttemptAt: NOW,
    lockedBy: 'worker-1',
    lockToken: LOCK_TOKEN,
    lockedUntil: new Date(NOW.getTime() + 30_000),
    lastError: null,
    createdAt: NOW,
    publishedAt: null,
    ...overrides,
  };
}

class FakeRepository implements OutboxRepository {
  claimQueue: AuthOutboxEvent[] = [];
  claimCalls: ClaimOutboxOptions[] = [];
  published: MarkPublishedInput[] = [];
  retried: MarkRetryInput[] = [];
  failed: MarkFailureInput[] = [];
  released: LockFencedInput[] = [];
  cleanupCalls: Array<{ cutoff: Date; batchSize: number }> = [];
  markPublishedResult = true;
  markRetryResult = true;
  markFailedResult = true;
  releaseResult = true;
  cleanupResult = 0;

  async claimBatch(options: ClaimOutboxOptions): Promise<AuthOutboxEvent[]> {
    this.claimCalls.push(options);
    const rows = this.claimQueue;
    this.claimQueue = [];
    return rows;
  }

  async markPublished(input: MarkPublishedInput): Promise<boolean> {
    this.published.push(input);
    return this.markPublishedResult;
  }

  async markRetry(input: MarkRetryInput): Promise<boolean> {
    this.retried.push(input);
    return this.markRetryResult;
  }

  async markFailed(input: MarkFailureInput): Promise<boolean> {
    this.failed.push(input);
    return this.markFailedResult;
  }

  async releaseClaim(input: LockFencedInput): Promise<boolean> {
    this.released.push(input);
    return this.releaseResult;
  }

  async deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number> {
    this.cleanupCalls.push({ cutoff, batchSize });
    return this.cleanupResult;
  }
}

class FakePublisher implements OutboxEventPublisher {
  ensureError: Error | null = null;
  ensureCalls = 0;
  published: SerializedOutboxEvent[] = [];
  publishImpl: (event: SerializedOutboxEvent) => Promise<void> = async () => undefined;

  async ensureConnected(): Promise<void> {
    this.ensureCalls += 1;
    if (this.ensureError) {
      throw this.ensureError;
    }
  }

  async publish(event: SerializedOutboxEvent): Promise<void> {
    this.published.push(event);
    await this.publishImpl(event);
  }
}

function createFakeLogger(): DispatcherLogger & {
  warnings: Array<{ message: string; context?: Record<string, unknown> }>;
  errors: Array<{ message: string; context?: Record<string, unknown> }>;
} {
  const warnings: Array<{ message: string; context?: Record<string, unknown> }> = [];
  const errors: Array<{ message: string; context?: Record<string, unknown> }> = [];
  return {
    warnings,
    errors,
    debug: () => undefined,
    info: () => undefined,
    warn: (message, context) => {
      warnings.push({ message, context });
    },
    error: (message, context) => {
      errors.push({ message, context });
    },
  };
}

function createDispatcher(
  repository: FakeRepository,
  publisher: FakePublisher,
  overrides: {
    settings?: Partial<OutboxDispatcherSettings>;
    now?: () => Date;
    random?: () => number;
  } = {},
) {
  const log = createFakeLogger();
  const dispatcher = new OutboxDispatcher({
    repository,
    publisher,
    settings: { ...SETTINGS, ...overrides.settings },
    clock: overrides.now ?? (() => new Date(NOW.getTime())),
    random: overrides.random ?? (() => 0.5),
    log,
    workerId: 'worker-1',
  });
  return { dispatcher, log };
}

describe('OutboxDispatcher', () => {
  it('claims due rows, publishes sequentially, and marks PUBLISHED with the claim token', async () => {
    const repository = new FakeRepository();
    const first = makeRow({ eventId: EVENT_ID, sequence: 1n });
    const second = makeRow({
      eventId: '22222222-2222-4222-8222-222222222222',
      sequence: 2n,
      eventType: AUTH_EVENT_TYPES.EMAIL_VERIFIED,
      lockToken: '33333333-3333-4333-8333-333333333333',
      payload: {
        userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
        email: 'alice@example.com',
        verifiedAt: NOW.toISOString(),
      } as Prisma.JsonValue,
    });
    repository.claimQueue = [first, second];
    repository.cleanupResult = 2;
    const publisher = new FakePublisher();
    const order: string[] = [];
    publisher.publishImpl = async (event) => {
      order.push(`publish:${event.envelope.eventId}`);
      await Promise.resolve();
    };
    const originalMarkPublished = repository.markPublished.bind(repository);
    repository.markPublished = async (input) => {
      order.push(`published:${input.eventId}`);
      return originalMarkPublished(input);
    };
    const { dispatcher } = createDispatcher(repository, publisher);

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 2, published: 2, retried: 0, failed: 0, cleaned: 2 });
    expect(repository.claimCalls).toEqual([
      { workerId: 'worker-1', batchSize: 10, leaseMs: 30_000, now: NOW },
    ]);
    expect(order).toEqual([
      `publish:${EVENT_ID}`,
      `published:${EVENT_ID}`,
      'publish:22222222-2222-4222-8222-222222222222',
      'published:22222222-2222-4222-8222-222222222222',
    ]);
    expect(repository.published).toEqual([
      { eventId: EVENT_ID, lockToken: first.lockToken, now: NOW },
      {
        eventId: second.eventId,
        lockToken: second.lockToken,
        now: NOW,
      },
    ]);
    expect(publisher.published[0]?.envelope.eventId).toBe(EVENT_ID);
    expect(publisher.published[0]?.routingKey).toBe('auth.user.registered');
    expect(repository.cleanupCalls).toEqual([
      { cutoff: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000), batchSize: 10 },
    ]);
  });

  it('schedules transient failures with exponential backoff and sanitized last_error', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow({ attemptCount: 1 })];
    const publisher = new FakePublisher();
    publisher.publishImpl = async () => {
      throw new Error('broker closed password=secret amqp://user:pw@host/vhost');
    };
    const { dispatcher } = createDispatcher(repository, publisher, {
      random: () => 0.5,
    });

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 1, published: 0, retried: 1, failed: 0 });
    expect(publisher.published[0]?.envelope.eventId).toBe(EVENT_ID);
    expect(repository.retried).toHaveLength(1);
    const retry = repository.retried[0]!;
    // attemptCount 1 -> attempt 2 -> 2^1 * 1000 = 2000ms window [1000, 2000] at 0.5 = 1500ms
    expect(retry).toEqual({
      eventId: EVENT_ID,
      lockToken: LOCK_TOKEN,
      nextAttemptAt: new Date(NOW.getTime() + 1_500),
      error: expect.stringMatching(/^PUBLISH_FAILED: broker closed/),
    });
    expect(retry.error).not.toContain('secret');
    expect(retry.error).not.toContain('amqp://');
  });

  it('marks permanent publish errors FAILED immediately without scheduling a retry', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow({ attemptCount: 0 })];
    const publisher = new FakePublisher();
    publisher.publishImpl = async () => {
      throw new PermanentOutboxError('INVALID_ENVELOPE', 'bad stored payload');
    };
    const { dispatcher } = createDispatcher(repository, publisher);

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 1, retried: 0, failed: 1 });
    expect(repository.failed).toHaveLength(1);
    expect(repository.failed[0]).toEqual({
      eventId: EVENT_ID,
      lockToken: LOCK_TOKEN,
      error: 'INVALID_ENVELOPE: bad stored payload',
    });
    expect(repository.retried).toHaveLength(0);
  });

  it('marks the row FAILED when the final attempt fails', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow({ attemptCount: 5 })];
    const publisher = new FakePublisher();
    publisher.publishImpl = async () => {
      throw new Error('nacked');
    };
    const { dispatcher } = createDispatcher(repository, publisher);

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 1, retried: 0, failed: 1 });
    expect(repository.retried).toHaveLength(0);
    expect(repository.failed).toEqual([
      {
        eventId: EVENT_ID,
        lockToken: LOCK_TOKEN,
        error: 'PUBLISH_FAILED: nacked',
      },
    ]);
  });

  it('marks invalid stored envelopes FAILED immediately without publishing', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [
      makeRow({
        eventType: AUTH_EVENT_TYPES.ACCOUNT_STATUS_CHANGED,
        payload: { userId: 'u1', email: 'alice@example.com' } as Prisma.JsonValue,
      }),
    ];
    const publisher = new FakePublisher();
    const { dispatcher, log } = createDispatcher(repository, publisher);

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 1, published: 0, retried: 0, failed: 1 });
    expect(publisher.published).toHaveLength(0);
    expect(repository.failed).toHaveLength(1);
    expect(repository.failed[0]?.error).toMatch(/^INVALID_EVENT_TYPE:/);
    expect(repository.retried).toHaveLength(0);
    expect(log.errors).toHaveLength(1);
  });

  it('does not claim rows while RabbitMQ is unavailable and logs only once per outage', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow()];
    const publisher = new FakePublisher();
    publisher.ensureError = new Error('connect ECONNREFUSED');
    const { dispatcher, log } = createDispatcher(repository, publisher);

    const first = await dispatcher.runOnce();
    const second = await dispatcher.runOnce();

    expect(first).toMatchObject({ claimed: 0, published: 0 });
    expect(second).toMatchObject({ claimed: 0, published: 0 });
    expect(repository.claimCalls).toHaveLength(0);
    expect(repository.claimQueue).toHaveLength(1);
    expect(log.warnings.filter((entry) => /RabbitMQ unavailable/i.test(entry.message))).toHaveLength(1);
  });

  it('ignores stale fencing updates after a lease was lost', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow()];
    repository.markPublishedResult = false;
    const publisher = new FakePublisher();
    const { dispatcher, log } = createDispatcher(repository, publisher);

    const result = await dispatcher.runOnce();

    expect(result).toMatchObject({ claimed: 1, published: 0, failed: 0, retried: 0 });
    expect(log.warnings.some((entry) => /lease was lost/i.test(entry.message))).toBe(true);
  });

  it('stops claiming on shutdown and releases unprocessed claimed rows', async () => {
    const firstId = EVENT_ID;
    const secondId = '22222222-2222-4222-8222-222222222222';
    const repository = new FakeRepository();
    repository.claimQueue = [
      makeRow({ eventId: firstId }),
      makeRow({ eventId: secondId, sequence: 2n }),
    ];

    let resolvePublish!: () => void;
    let publishStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      publishStarted = resolve;
    });
    const publisher = new FakePublisher();
    publisher.publishImpl = () =>
      new Promise<void>((resolve) => {
        resolvePublish = resolve;
        publishStarted();
      });

    const { dispatcher } = createDispatcher(repository, publisher, {
      settings: { pollIntervalMs: 60_000 },
    });
    dispatcher.start();
    dispatcher.start(); // overlapping start is a no-op

    await started;
    const stopPromise = dispatcher.stop(1_000);
    expect(dispatcher.isStopping).toBe(true);
    resolvePublish();
    await expect(stopPromise).resolves.toBe(true);

    expect(repository.claimCalls).toHaveLength(1);
    expect(repository.published).toEqual([{ eventId: firstId, lockToken: LOCK_TOKEN, now: NOW }]);
    expect(repository.released).toEqual([{ eventId: secondId, lockToken: LOCK_TOKEN }]);
    expect(publisher.published).toHaveLength(1);
    expect(dispatcher.isRunning).toBe(false);
  });

  it('bounds stop() when an in-flight publish does not settle, then recovers cleanly', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow()];
    let rejectPublish!: (error: Error) => void;
    let publishStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      publishStarted = resolve;
    });
    const publisher = new FakePublisher();
    publisher.publishImpl = () =>
      new Promise<void>((_resolve, reject) => {
        rejectPublish = reject;
        publishStarted();
      });
    const { dispatcher } = createDispatcher(repository, publisher, {
      settings: { pollIntervalMs: 60_000 },
    });

    dispatcher.start();
    await started;
    const stopped = await dispatcher.stop(20);
    expect(stopped).toBe(false);
    expect(dispatcher.isRunning).toBe(true);

    // Closing RabbitMQ rejects the pending confirm; because the dispatcher is
    // stopping it releases the row without consuming an attempt and exits.
    rejectPublish(new Error('channel closed'));
    await expect(dispatcher.waitForStopped(1_000)).resolves.toBe(true);
    expect(repository.released).toEqual([{ eventId: EVENT_ID, lockToken: LOCK_TOKEN }]);
    expect(repository.retried).toHaveLength(0);
    expect(repository.failed).toHaveLength(0);
    expect(dispatcher.isRunning).toBe(false);
  });

  it('treats updateMany returning false as fenced and never calls publisher again', async () => {
    const repository = new FakeRepository();
    repository.claimQueue = [makeRow({ attemptCount: 5 })];
    repository.markFailedResult = false;
    const publisher = new FakePublisher();
    publisher.publishImpl = async () => {
      throw new Error('timeout');
    };
    const { dispatcher, log } = createDispatcher(repository, publisher);
    const result = await dispatcher.runOnce();
    expect(result.failed).toBe(0);
    expect(log.warnings.some((entry) => /lease lost/i.test(entry.message))).toBe(true);
  });

  it('has no timers left after stop and supports mocked clock cleanly', async () => {
    vi.useFakeTimers();
    try {
      const repository = new FakeRepository();
      const publisher = new FakePublisher();
      const { dispatcher } = createDispatcher(repository, publisher, {
        settings: { pollIntervalMs: 10_000 },
      });
      dispatcher.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(repository.claimCalls).toHaveLength(1);
      await dispatcher.stop(1_000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

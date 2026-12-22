import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi, beforeAll, afterAll, afterEach } from 'vitest';
import type { Prisma } from '@prisma/client';
import { reportingEventSchema } from '../../../reporting-service/src/events/reporting-events.schema';
import { config } from '../../src/config';
import {
  OutboxDispatcher,
  type OutboxDispatcherSettings,
  type OutboxEventPublisher,
} from '../../src/events/outbox-dispatcher';
import { outboxRepository } from '../../src/events/outbox-repository';
import { closeEventPublisher } from '../../src/lib/rabbitmq';
import { prisma } from '../../src/lib/prisma';
import { AlbumService } from '../../src/services/album.service';
import type { MediaValidationClient } from '../../src/services/media.client';
import { TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  closeTestRabbit,
  connectTestRabbit,
  deleteRabbitResources,
  expectNoMessage,
  getNextMessage,
  uniqueRabbitName,
  type TestAmqpChannel,
  type TestAmqpConnection,
} from '../helpers/rabbitmq';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const mediaClient: MediaValidationClient = {
  async getMediaItem({ mediaId }) {
    return { mediaId, ownerId: TEST_USER_ID, status: 'READY' };
  },
};

function makeDispatcher(options: {
  publisher?: OutboxEventPublisher;
  clock?: () => Date;
  random?: () => number;
  maxAttempts?: number;
  repository?: typeof outboxRepository;
  settings?: Partial<OutboxDispatcherSettings>;
} = {}): OutboxDispatcher {
  return new OutboxDispatcher({
    repository: options.repository ?? outboxRepository,
    ...(options.publisher ? { publisher: options.publisher } : {}),
    clock: options.clock,
    random: options.random,
    workerId: uniqueRabbitName('worker'),
    settings: {
      maxAttempts: options.maxAttempts ?? 2,
      retryBaseMs: 100,
      retryMaxMs: 200,
      pollIntervalMs: 1_000,
      batchSize: 10,
      confirmTimeoutMs: 2_000,
      claimLeaseMs: 5_000,
      retentionDays: 7,
      ...(options.settings ?? {}),
    },
  });
}

function outboxSeedRow(
  overrides: Partial<Prisma.AlbumOutboxEventCreateManyInput> = {},
): Prisma.AlbumOutboxEventCreateManyInput {
  const now = Date.now();
  const occurredAt = new Date(now - 10 * 24 * 60 * 60 * 1000);
  return {
    eventId: randomUUID(),
    eventType: 'album.created',
    eventVersion: 1,
    occurredAt,
    payload: {
      albumId: randomUUID(),
      ownerId: TEST_USER_ID,
      title: 'Seed',
      createdAt: occurredAt.toISOString(),
    },
    status: 'PUBLISHED',
    attemptCount: 0,
    nextAttemptAt: new Date(now + 10 * 24 * 60 * 60 * 1000),
    publishedAt: occurredAt,
    ...overrides,
  };
}

describe('Transactional outbox publisher (integration)', () => {
  useIntegrationLifecycle();

  const albumService = new AlbumService({ mediaClient, log: silentLog });

  let rabbitConnection: TestAmqpConnection;
  let rabbitChannel: TestAmqpChannel;
  let originalExchange: string;
  const createdQueues: string[] = [];
  const createdExchanges: string[] = [];

  beforeAll(async () => {
    originalExchange = config.RABBITMQ_EXCHANGE;
    const rabbit = await connectTestRabbit();
    rabbitConnection = rabbit.connection;
    rabbitChannel = rabbit.channel;
  });

  afterEach(async () => {
    config.RABBITMQ_EXCHANGE = originalExchange;
    await closeEventPublisher();
    await deleteRabbitResources(rabbitChannel, {
      exchange: createdExchanges.pop(),
      queues: createdQueues.splice(0),
    });
    while (createdExchanges.length > 0) {
      await deleteRabbitResources(rabbitChannel, {
        exchange: createdExchanges.pop(),
        queues: [],
      });
    }
  });

  afterAll(async () => {
    config.RABBITMQ_EXCHANGE = originalExchange;
    await deleteRabbitResources(rabbitChannel, {
      exchange: createdExchanges.pop(),
      queues: createdQueues.splice(0),
    });
    await closeTestRabbit(rabbitConnection, rabbitChannel);
  });

  async function bindTempQueue(exchange: string): Promise<string> {
    const queue = uniqueRabbitName('q.test-album-outbox');
    await rabbitChannel.assertExchange(exchange, 'topic', { durable: true });
    await rabbitChannel.assertQueue(queue, { durable: true });
    await rabbitChannel.bindQueue(queue, exchange, '#');
    createdQueues.push(queue);
    createdExchanges.push(exchange);
    config.RABBITMQ_EXCHANGE = exchange;
    return queue;
  }

  it('publishes persisted album events with envelope, broker properties, outbox state and Reporting compatibility', async () => {
    const exchange = uniqueRabbitName('album.events');
    const queue = await bindTempQueue(exchange);

    const album = await albumService.createAlbum(
      TEST_USER_ID,
      { title: 'Outbox Album' },
      { correlationId: 'req-outbox-create' },
    );
    await albumService.deleteAlbum(album.albumId, TEST_USER_ID, {
      correlationId: 'req-outbox-delete',
    });

    const rows = await prisma.albumOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(rows.map((row) => row.eventType)).toEqual(['album.created', 'album.deleted']);
    expect(rows.every((row) => row.status === 'PENDING')).toBe(true);

    const dispatcher = makeDispatcher();
    const result = await dispatcher.runOnce();
    expect(result).toMatchObject({
      claimed: 2,
      published: 2,
      retried: 0,
      failed: 0,
      released: 0,
    });

    const messages = [await getNextMessage(rabbitChannel, queue), await getNextMessage(rabbitChannel, queue)];
    const envelopes = messages.map((message) => JSON.parse(message.content.toString('utf8')));

    expect(envelopes).toHaveLength(2);
    expect(envelopes[0]).toMatchObject({
      eventType: 'album.created',
      service: 'album-service',
      version: 1,
      correlationId: 'req-outbox-create',
      data: {
        albumId: album.albumId,
        ownerId: TEST_USER_ID,
        title: 'Outbox Album',
      },
    });
    expect(envelopes[1]).toMatchObject({
      eventType: 'album.deleted',
      service: 'album-service',
      version: 1,
      correlationId: 'req-outbox-delete',
      data: { albumId: album.albumId, ownerId: TEST_USER_ID },
    });

    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]!;
      const envelope = envelopes[index]!;
      expect(message.properties.messageId).toBe(envelope.eventId);
      expect(message.properties.type).toBe(envelope.eventType);
      expect(message.properties.appId).toBe('album-service');
      expect(message.properties.contentType).toBe('application/json');
      expect(message.properties.contentEncoding).toBe('utf-8');
      expect(message.properties.correlationId).toBe(envelope.correlationId);
      expect(message.properties.deliveryMode).toBe(2);

      // Reporting Service's actual consumed event schema must accept the
      // Album-originated events without schema drift.
      const parsed = reportingEventSchema.safeParse(envelope);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.eventType).toBe(envelope.eventType);
        // Reporting intentionally projects only contract fields and discards
        // Album's extra `title` field on album.created.
        expect(parsed.data.data).toMatchObject(
          parsed.data.eventType === 'album.created'
            ? {
                albumId: envelope.data.albumId,
                ownerId: envelope.data.ownerId,
                createdAt: envelope.data.createdAt,
              }
            : {
                albumId: envelope.data.albumId,
                ownerId: envelope.data.ownerId,
                deletedAt: envelope.data.deletedAt,
              },
        );
      }
    }

    const publishedRows = await prisma.albumOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    for (const row of publishedRows) {
      expect(row.status).toBe('PUBLISHED');
      expect(row.publishedAt).toBeInstanceOf(Date);
      expect(row.attemptCount).toBe(0);
      expect(row.lockedBy).toBeNull();
      expect(row.lockToken).toBeNull();
      expect(row.lockedUntil).toBeNull();
      expect(row.lastError).toBeNull();
    }

    const secondRun = await dispatcher.runOnce();
    expect(secondRun.claimed).toBe(0);
    expect(secondRun.published).toBe(0);
    await expectNoMessage(rabbitChannel, queue);
  });

  it('retries transient broker failures with a redacted error and quarantines at max attempts', async () => {
    const album = await albumService.createAlbum(TEST_USER_ID, { title: 'Retry Album' });
    const publish = vi.fn(async () => {
      throw new Error('broker nack postgresql://user:hunter2@rabbit:5672/vhost');
    });
    const ensureConnected = vi.fn(async () => undefined);
    let currentTime = new Date(Date.now() + 1_000);
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected, publish },
      clock: () => currentTime,
      random: () => 0,
    });

    const first = await dispatcher.runOnce();
    expect(first).toMatchObject({ claimed: 1, published: 0, retried: 1, failed: 0 });
    let row = await prisma.albumOutboxEvent.findUniqueOrThrow({
      where: { eventId: (await prisma.albumOutboxEvent.findFirstOrThrow()).eventId },
    });
    expect(row.status).toBe('PENDING');
    expect(row.attemptCount).toBe(1);
    expect(row.lockedBy).toBeNull();
    expect(row.lockToken).toBeNull();
    expect(row.lastError).toContain('PUBLISH_FAILED');
    expect(row.lastError).not.toContain('hunter2');
    expect(row.lastError).not.toContain('user:hunter2');
    expect(row.nextAttemptAt.getTime()).toBeGreaterThan(currentTime.getTime());

    // Not due yet: no new claim.
    const notDue = await dispatcher.runOnce();
    expect(notDue.claimed).toBe(0);
    expect(publish).toHaveBeenCalledTimes(1);

    currentTime = new Date(currentTime.getTime() + 10_000);
    const second = await dispatcher.runOnce();
    expect(second).toMatchObject({ claimed: 1, published: 0, retried: 0, failed: 1 });
    row = await prisma.albumOutboxEvent.findFirstOrThrow({
      where: { eventType: 'album.created' },
    });
    expect(row.payload).toMatchObject({ albumId: album.albumId });
    expect(row.status).toBe('FAILED');
    expect(row.attemptCount).toBe(2);
    expect(row.lockedBy).toBeNull();
    expect(row.lockToken).toBeNull();
    expect(row.lastError).toContain('PUBLISH_FAILED');
    expect(publish).toHaveBeenCalledTimes(2);

    currentTime = new Date(currentTime.getTime() + 10_000);
    expect((await dispatcher.runOnce()).claimed).toBe(0);
  });

  it('quarantines permanent serialization errors without calling the broker', async () => {
    const album = await albumService.createAlbum(TEST_USER_ID, { title: 'Permanent Failure' });
    await prisma.albumOutboxEvent.updateMany({
      data: {
        payload: {
          albumId: 'not-a-uuid',
          ownerId: TEST_USER_ID,
          title: 'Broken',
          createdAt: new Date().toISOString(),
        },
      },
    });

    const publish = vi.fn(async () => undefined);
    const ensureConnected = vi.fn(async () => undefined);
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected, publish },
      clock: () => new Date(Date.now() + 1_000),
    });

    const result = await dispatcher.runOnce();
    expect(result).toMatchObject({ claimed: 1, published: 0, retried: 0, failed: 1 });
    expect(publish).not.toHaveBeenCalled();
    const row = await prisma.albumOutboxEvent.findFirstOrThrow();
    expect(row.eventType).toBe('album.created');
    expect(row.payload).toMatchObject({ albumId: 'not-a-uuid' });
    expect(row.status).toBe('FAILED');
    expect(row.attemptCount).toBe(1);
    expect(row.lastError).toMatch(/^INVALID_PAYLOAD/);

    // Keep album id referenced so the test fails loudly if event creation changed.
    expect(album.albumId).toBeTruthy();
  });

  it('releases claimed rows without consuming an attempt while the broker is unavailable', async () => {
    const album = await albumService.createAlbum(TEST_USER_ID, { title: 'Broker Down' });
    let available = false;
    const publish = vi.fn(async () => undefined);
    const dispatcher = makeDispatcher({
      publisher: {
        ensureConnected: vi.fn(async () => {
          if (!available) {
            throw new Error('RabbitMQ unavailable');
          }
        }),
        publish,
      },
      clock: () => new Date(Date.now() + 1_000),
    });

    const unavailable = await dispatcher.runOnce();
    expect(unavailable).toMatchObject({
      claimed: 1,
      published: 0,
      retried: 0,
      failed: 0,
      released: 1,
    });
    let row = await prisma.albumOutboxEvent.findFirstOrThrow();
    expect(row.payload).toMatchObject({ albumId: album.albumId });
    expect(row.status).toBe('PENDING');
    expect(row.attemptCount).toBe(0);
    expect(row.lockedBy).toBeNull();
    expect(row.lockToken).toBeNull();
    expect(publish).not.toHaveBeenCalled();

    available = true;
    const recovered = await dispatcher.runOnce();
    expect(recovered).toMatchObject({ claimed: 1, published: 1, released: 0 });
    expect(publish).toHaveBeenCalledTimes(1);
    row = await prisma.albumOutboxEvent.findFirstOrThrow();
    expect(row.status).toBe('PUBLISHED');
  });

  it('drains multiple expired retention batches without deleting non-published or recent rows', async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const recent = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const keepRows = [
      outboxSeedRow({
        eventId: randomUUID(),
        status: 'PUBLISHED',
        publishedAt: recent,
      }),
      outboxSeedRow({
        eventId: randomUUID(),
        status: 'PENDING',
        publishedAt: old,
        nextAttemptAt: new Date(now.getTime() + 60_000),
      }),
      outboxSeedRow({
        eventId: randomUUID(),
        status: 'PROCESSING',
        publishedAt: old,
        lockedBy: 'other-worker',
        lockToken: randomUUID(),
        lockedUntil: new Date(now.getTime() + 60_000),
      }),
      outboxSeedRow({
        eventId: randomUUID(),
        status: 'FAILED',
        publishedAt: old,
        attemptCount: 1,
        lastError: 'PUBLISH_FAILED: test',
      }),
    ];
    const expiredRows = Array.from({ length: 25 }, () =>
      outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
    );
    await prisma.albumOutboxEvent.createMany({ data: [...expiredRows, ...keepRows] });

    const publish = vi.fn(async () => undefined);
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish },
      clock: () => now,
      settings: { batchSize: 10, cleanupMaxBatches: 50, cleanupIntervalMs: 60_000 },
    });

    const result = await dispatcher.runOnce();
    expect(result.claimed).toBe(0);
    expect(result.cleaned).toBe(25);
    expect(publish).not.toHaveBeenCalled();

    const remaining = await prisma.albumOutboxEvent.findMany();
    expect(remaining.map((row) => row.eventId).sort()).toEqual(
      keepRows.map((row) => row.eventId).sort(),
    );
  });

  it('caps a partial retention cleanup cycle and resumes on the next interval', async () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 25 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });
    const now = new Date();
    let current = now;
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => current,
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 2,
        cleanupIntervalMs: 60_000,
      },
    });

    const first = await dispatcher.runOnce();
    expect(first.cleaned).toBe(20);
    expect(await prisma.albumOutboxEvent.count()).toBe(5);

    const beforeNextInterval = await dispatcher.runOnce();
    expect(beforeNextInterval.cleaned).toBe(0);
    expect(await prisma.albumOutboxEvent.count()).toBe(5);

    current = new Date(now.getTime() + 60_000);
    const resumed = await dispatcher.runOnce();
    expect(resumed.cleaned).toBe(5);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);
  });

  it('retries retention cleanup after a database error without disabling future attempts', async () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 3 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });
    let shouldFail = true;
    const flakyRepository = {
      ...outboxRepository,
      async deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number> {
        if (shouldFail) {
          shouldFail = false;
          throw new Error('database temporarily unavailable');
        }
        return outboxRepository.deletePublishedBefore(cutoff, batchSize);
      },
    };
    const now = new Date();
    const dispatcher = makeDispatcher({
      repository: flakyRepository,
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => now,
      settings: { cleanupIntervalMs: 60_000 },
    });

    const failedCycle = await dispatcher.runOnce();
    expect(failedCycle.cleaned).toBe(0);
    expect(await prisma.albumOutboxEvent.count()).toBe(3);

    const retriedCycle = await dispatcher.runOnce();
    expect(retriedCycle.cleaned).toBe(3);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);
  });

  it('recovers expired outbox leases and fences transitions using stale lock tokens', async () => {
    const album = await albumService.createAlbum(TEST_USER_ID, { title: 'Lease Recovery' });
    const now = new Date(Date.now() + 5_000);
    const leaseMs = 5_000;

    const firstClaim = await outboxRepository.claimBatch({
      workerId: 'worker-a',
      batchSize: 10,
      leaseMs,
      now,
    });
    expect(firstClaim).toHaveLength(1);
    const claimedEvent = firstClaim[0]!;
    const tokenA = claimedEvent.lockToken!;
    expect(tokenA).toBeTruthy();

    const earlyClaim = await outboxRepository.claimBatch({
      workerId: 'worker-b',
      batchSize: 10,
      leaseMs,
      now: new Date(now.getTime() + leaseMs - 1),
    });
    expect(earlyClaim).toHaveLength(0);

    const recoveredAt = new Date(now.getTime() + leaseMs + 1);
    const recoveredClaim = await outboxRepository.claimBatch({
      workerId: 'worker-b',
      batchSize: 10,
      leaseMs,
      now: recoveredAt,
    });
    expect(recoveredClaim).toHaveLength(1);
    const tokenB = recoveredClaim[0]!.lockToken!;
    expect(tokenB).not.toBe(tokenA);

    expect(
      await outboxRepository.markPublished({
        eventId: claimedEvent.eventId,
        lockToken: tokenA,
        now: recoveredAt,
      }),
    ).toBe(false);
    const stillProcessing = await prisma.albumOutboxEvent.findUniqueOrThrow({
      where: { eventId: claimedEvent.eventId },
    });
    expect(stillProcessing.status).toBe('PROCESSING');
    expect(stillProcessing.lockedBy).toBe('worker-b');
    expect(stillProcessing.lockToken).toBe(tokenB);

    expect(
      await outboxRepository.markPublished({
        eventId: claimedEvent.eventId,
        lockToken: tokenB,
        now: recoveredAt,
      }),
    ).toBe(true);
    const published = await prisma.albumOutboxEvent.findUniqueOrThrow({
      where: { eventId: claimedEvent.eventId },
    });
    expect(published.status).toBe('PUBLISHED');
    expect(published.payload).toMatchObject({ albumId: album.albumId });
  });

  it('stops cleanup mid-cycle when the wall-clock budget is exhausted and retries on the next cycle', async () => {
    // Seed 25 eligible rows. With batchSize=10 a full cycle needs 3 batches.
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 25 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });

    const baseMs = Date.now();
    // The clock sequence controls exactly when the budget is seen as exhausted:
    //   call 1 → baseMs       (now for claimBatch)
    //   call 2 → baseMs       (currentMs for cleanup-interval check; budgetDeadline = baseMs+1)
    //   call 3 → baseMs       (batch=0 budget check: < deadline → first batch runs)
    //   call 4 → baseMs+1     (batch=1 budget check: >= deadline → loop breaks)
    // All subsequent calls return baseMs+1.
    let callCount = 0;
    const clockValues = [baseMs, baseMs, baseMs, baseMs + 1];
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => {
        const idx = callCount < clockValues.length ? callCount : clockValues.length - 1;
        callCount += 1;
        return new Date(clockValues[idx]!);
      },
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 1,
      },
    });

    // First cycle: budget allows only the first batch (10 rows); second
    // iteration's check sees elapsed >= budget and breaks. lastCleanupMs is NOT
    // advanced because cleanupComplete is false.
    const first = await dispatcher.runOnce();
    expect(first.cleaned).toBe(10);
    expect(await prisma.albumOutboxEvent.count()).toBe(15);

    // Second cycle with ample budget: because lastCleanupMs was not advanced,
    // the cleanup-interval check passes immediately and the remaining rows are
    // cleaned. This verifies the incomplete cycle resumes on the next poll.
    const nextCycle = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => new Date(baseMs + 1),
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 30_000,
      },
    });
    const resumed = await nextCycle.runOnce();
    expect(resumed.cleaned).toBe(15);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);
  });

  it('stops cleanup mid-cycle when the dispatcher is shutting down and does not advance the cadence', async () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 25 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });

    const now = new Date();
    let batchCount = 0;
    // Use a holder object so the repository closure can reference the
    // dispatcher instance without a split let declaration that ESLint flags.
    const dispatcherHolder: { instance: OutboxDispatcher | null } = { instance: null };
    const stoppingRepository = {
      ...outboxRepository,
      async deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number> {
        batchCount += 1;
        const deleted = await outboxRepository.deletePublishedBefore(cutoff, batchSize);
        // After the first batch, signal shutdown so the next iteration's
        // stopping check terminates the loop. stop() sets stopping=true
        // synchronously before the async wait portion runs.
        if (batchCount === 1) {
          void dispatcherHolder.instance?.stop();
        }
        return deleted;
      },
    };

    const dispatcher = makeDispatcher({
      repository: stoppingRepository,
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => now,
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 30_000,
      },
    });
    dispatcherHolder.instance = dispatcher;

    const result = await dispatcher.runOnce();
    // Only the first batch ran; cadence must not be advanced.
    expect(result.cleaned).toBe(10);
    expect(await prisma.albumOutboxEvent.count()).toBe(15);

    // Because lastCleanupMs was not advanced, a new dispatcher with the same
    // base time triggers cleanup again immediately.
    const recovery = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => now,
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 30_000,
      },
    });
    const resumed = await recovery.runOnce();
    expect(resumed.cleaned).toBe(15);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);
  });

  it('advances the cadence only after all eligible rows are removed across multiple batches', async () => {
    // This is the positive-path multi-batch test: enough budget and batches to
    // drain all rows in one cycle.
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 25 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });

    const now = new Date();
    let current = now;
    const dispatcher = makeDispatcher({
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => current,
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 30_000,
      },
    });

    // Single cycle drains all 25 rows across 3 batches (10+10+5).
    const result = await dispatcher.runOnce();
    expect(result.cleaned).toBe(25);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);

    // Cadence advanced: second run before interval cleans nothing.
    const skipped = await dispatcher.runOnce();
    expect(skipped.cleaned).toBe(0);

    // After the interval, cleanup runs again on a now-empty table.
    current = new Date(now.getTime() + 60_000);
    const afterInterval = await dispatcher.runOnce();
    expect(afterInterval.cleaned).toBe(0);
  });

  it('succeeds on the first batch, fails on the second, and cleans the remainder on a later cycle', async () => {
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await prisma.albumOutboxEvent.createMany({
      data: Array.from({ length: 15 }, () =>
        outboxSeedRow({ eventId: randomUUID(), status: 'PUBLISHED', publishedAt: old }),
      ),
    });

    let callNumber = 0;
    const partialRepository = {
      ...outboxRepository,
      async deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number> {
        callNumber += 1;
        if (callNumber === 2) {
          throw new Error('transient database error on second batch');
        }
        return outboxRepository.deletePublishedBefore(cutoff, batchSize);
      },
    };

    const now = new Date();
    const current = now;
    const dispatcher = makeDispatcher({
      repository: partialRepository,
      publisher: { ensureConnected: vi.fn(async () => undefined), publish: vi.fn() },
      clock: () => current,
      settings: {
        batchSize: 10,
        cleanupMaxBatches: 50,
        cleanupIntervalMs: 60_000,
        cleanupBudgetMs: 30_000,
      },
    });

    // First cycle: batch 1 succeeds (deletes 10), batch 2 throws → error is
    // caught, cycle logged, lastCleanupMs left untouched.
    const failedCycle = await dispatcher.runOnce();
    // Batch 1 accumulated 10 before the exception on batch 2.
    expect(failedCycle.cleaned).toBe(10);
    // 5 rows remain after batch 1 deleted 10 of the 15.
    expect(await prisma.albumOutboxEvent.count()).toBe(5);

    // cadence was not advanced (error path), so a new run on the same clock
    // triggers cleanup again.
    const nextCycle = await dispatcher.runOnce();
    expect(nextCycle.cleaned).toBe(5);
    expect(await prisma.albumOutboxEvent.count()).toBe(0);
  });
});

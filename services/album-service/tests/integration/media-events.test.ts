import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import {
  MediaEventsConsumer,
  type MediaEventsConsumerOptions,
} from '../../src/consumers/media-events.consumer';
import { getDlqName, getRetryQueueName } from '../../src/utils/retry';
import { albumMediaRepository } from '../../src/repositories/album-media.repository';
import { processedMediaEventRepository } from '../../src/repositories/processed-media-event.repository';
import { AlbumService } from '../../src/services/album.service';
import { MediaEventsService } from '../../src/services/media-events.service';
import type { MediaValidationClient } from '../../src/services/media.client';
import { TEST_USER_ID } from '../helpers/auth';
import { deferred } from '../helpers/fake-amqp';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  eventBody,
  makeMediaEvent,
  TEST_MEDIA_EVENT_MEDIA_ID,
} from '../helpers/media-events';
import {
  closeTestRabbit,
  connectTestRabbit,
  deleteRabbitResources,
  expectNoMessage,
  getNextMessage,
  publishConfirmed,
  uniqueRabbitName,
  waitForCondition,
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

async function waitForAdvisoryLockWaiter(): Promise<void> {
  await waitForCondition(
    async () => {
      const rows = await prisma.$queryRaw<Array<{ count: number }>>`
        SELECT count(*)::int AS "count"
        FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted
      `;
      return rows[0]?.count ?? 0;
    },
    { description: 'advisory lock waiter' },
  );
}

describe('Album media event integration', () => {
  useIntegrationLifecycle();

describe('Media event cleanup (integration)', () => {
  const albumService = new AlbumService({ mediaClient, log: silentLog });
  const eventsService = new MediaEventsService({ log: silentLog });

  it('removes media references across albums, compacts positions and never emits album.media_removed', async () => {
    const albumA = await albumService.createAlbum(TEST_USER_ID, { title: 'Album A' });
    const albumB = await albumService.createAlbum(TEST_USER_ID, { title: 'Album B' });
    const otherMedia = randomUUID();
    const deletedMedia = TEST_MEDIA_EVENT_MEDIA_ID;

    for (const [albumId, mediaId] of [
      [albumA.albumId, otherMedia],
      [albumA.albumId, deletedMedia],
      [albumA.albumId, randomUUID()],
      [albumB.albumId, deletedMedia],
      [albumB.albumId, randomUUID()],
    ] as const) {
      await albumService.addAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      });
    }

    const albumBMembers = await prisma.albumMedia.findMany({
      where: { albumId: albumB.albumId },
      orderBy: { position: 'asc' },
    });
    const keepMediaB = albumBMembers.find((row) => row.mediaId !== deletedMedia)!.mediaId;

    const outboxBefore = await prisma.albumOutboxEvent.count();
    const event = makeMediaEvent({
      data: {
        mediaId: deletedMedia,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:10:00.000Z',
      },
    });

    const decision = await eventsService.ingestEvent(eventBody(event), 0, 5);
    expect(decision).toEqual({ action: 'ack', status: 'applied' });

    expect(await prisma.albumMedia.count({ where: { mediaId: deletedMedia } })).toBe(0);
    const remainingA = await prisma.albumMedia.findMany({
      where: { albumId: albumA.albumId },
      orderBy: { position: 'asc' },
    });
    expect(remainingA.map((row) => row.position)).toEqual([0, 1]);
    expect(remainingA[0]!.mediaId).toBe(otherMedia);
    const remainingB = await prisma.albumMedia.findMany({
      where: { albumId: albumB.albumId },
      orderBy: { position: 'asc' },
    });
    expect(remainingB.map((row) => [row.mediaId, row.position])).toEqual([[keepMediaB, 0]]);

    // Cleanup must not publish any Album-owned media removal/reorder events.
    expect(await prisma.albumOutboxEvent.count()).toBe(outboxBefore);
    expect(
      await prisma.albumOutboxEvent.count({
        where: { eventType: { in: ['album.media_removed', 'album.media_reordered'] } },
      }),
    ).toBe(0);

    const processed = await prisma.processedMediaEvent.findUniqueOrThrow({
      where: { eventId: String(event.eventId) },
    });
    expect(processed).toMatchObject({
      eventType: 'media.deleted',
      eventVersion: 1,
      mediaId: deletedMedia,
    });

    // Redelivery of the same eventId is acknowledged idempotently with no side effects.
    const redelivered = await eventsService.ingestEvent(eventBody(event), 0, 5);
    expect(redelivered).toEqual({ action: 'ack', status: 'duplicate' });
    expect(await prisma.processedMediaEvent.count()).toBe(1);
    expect(await prisma.albumOutboxEvent.count()).toBe(outboxBefore);
  });

  it('lets an add holding the media lock commit before cleanup removes the membership', async () => {
    const workingService = new AlbumService({ mediaClient, log: silentLog });
    const album = await workingService.createAlbum(TEST_USER_ID, { title: 'Add First' });
    const mediaId = randomUUID();

    const insertReached = deferred<void>();
    const releaseInsert = deferred<void>();
    let paused = false;
    const pausedAddService = new AlbumService({
      mediaClient,
      log: silentLog,
      albumMedia: {
        ...albumMediaRepository,
        async insert(input, client) {
          const inserted = await albumMediaRepository.insert(input, client);
          if (!paused) {
            paused = true;
            insertReached.resolve();
            await releaseInsert.promise;
          }
          return inserted;
        },
      },
    });

    const addPromise = pausedAddService.addAlbumMedia({
      albumId: album.albumId,
      callerId: TEST_USER_ID,
      mediaId,
      bearerToken: 'token',
    });
    await insertReached.promise;

    const event = makeMediaEvent({
      data: {
        mediaId,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:10:00.000Z',
      },
    });
    const cleanupPromise = eventsService.ingestEvent(eventBody(event), 0, 5);

    // Ensure cleanup is actually blocked on the media advisory lock before
    // releasing the add transaction.
    await waitForAdvisoryLockWaiter();
    releaseInsert.resolve();

    const added = await addPromise;
    expect(added.mediaId).toBe(mediaId);
    expect(await cleanupPromise).toEqual({ action: 'ack', status: 'applied' });

    expect(await prisma.albumMedia.count({ where: { mediaId } })).toBe(0);
    expect(await prisma.processedMediaEvent.count()).toBe(1);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.media_removed' } }),
    ).toBe(0);
  });

  it('rejects an add that waits for cleanup and observes the committed deletion tombstone', async () => {
    const workingService = new AlbumService({ mediaClient, log: silentLog });
    const albumA = await workingService.createAlbum(TEST_USER_ID, { title: 'Cleanup First A' });
    const albumB = await workingService.createAlbum(TEST_USER_ID, { title: 'Cleanup First B' });
    const mediaId = randomUUID();
    await workingService.addAlbumMedia({
      albumId: albumA.albumId,
      callerId: TEST_USER_ID,
      mediaId,
      bearerToken: 'token',
    });

    const recordReached = deferred<void>();
    const releaseCleanup = deferred<void>();
    const pausedCleanupService = new MediaEventsService({
      log: silentLog,
      processedEvents: {
        async record(input, client) {
          const inserted = await processedMediaEventRepository.record(input, client);
          recordReached.resolve();
          await releaseCleanup.promise;
          return inserted;
        },
      },
    });

    const event = makeMediaEvent({
      data: {
        mediaId,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:10:00.000Z',
      },
    });
    const cleanupPromise = pausedCleanupService.ingestEvent(eventBody(event), 0, 5);
    await recordReached.promise;

    const mediaAddedBefore = await prisma.albumOutboxEvent.count({
      where: { eventType: 'album.media_added' },
    });
    const addOutcomePromise = workingService
      .addAlbumMedia({
        albumId: albumB.albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      })
      .then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (error: unknown) => ({ status: 'rejected' as const, error }),
      );

    await waitForAdvisoryLockWaiter();
    releaseCleanup.resolve();

    expect(await cleanupPromise).toEqual({ action: 'ack', status: 'applied' });
    const addOutcome = await addOutcomePromise;
    expect(addOutcome.status).toBe('rejected');
    if (addOutcome.status === 'rejected') {
      expect(addOutcome.error).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    }

    expect(await prisma.albumMedia.count({ where: { albumId: albumB.albumId } })).toBe(0);
    expect(await prisma.albumMedia.count({ where: { mediaId } })).toBe(0);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.media_added' } }),
    ).toBe(mediaAddedBefore);
    expect(
      await prisma.processedMediaEvent.count({
        where: { mediaId, eventType: 'media.deleted' },
      }),
    ).toBe(1);
  });

  it('rolls back failed cleanup state and succeeds on retry, retaining the tombstone', async () => {
    const workingService = new AlbumService({ mediaClient, log: silentLog });
    const album = await workingService.createAlbum(TEST_USER_ID, { title: 'Rollback' });
    const keepA = randomUUID();
    const deletedMedia = randomUUID();
    const keepB = randomUUID();
    for (const mediaId of [keepA, deletedMedia, keepB]) {
      await workingService.addAlbumMedia({
        albumId: album.albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      });
    }

    const failingCleanupService = new MediaEventsService({
      log: silentLog,
      albumMedia: {
        ...albumMediaRepository,
        async replacePositions() {
          throw new Error('position compaction failed');
        },
      },
    });
    const event = makeMediaEvent({
      data: {
        mediaId: deletedMedia,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:10:00.000Z',
      },
    });

    expect(await failingCleanupService.ingestEvent(eventBody(event), 0, 5)).toEqual({
      action: 'retry',
      reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
    expect(await prisma.processedMediaEvent.count()).toBe(0);
    const unchanged = await prisma.albumMedia.findMany({
      where: { albumId: album.albumId },
      orderBy: { position: 'asc' },
    });
    expect(unchanged.map((row) => [row.mediaId, row.position])).toEqual([
      [keepA, 0],
      [deletedMedia, 1],
      [keepB, 2],
    ]);

    expect(await eventsService.ingestEvent(eventBody(event), 1, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    const compacted = await prisma.albumMedia.findMany({
      where: { albumId: album.albumId },
      orderBy: { position: 'asc' },
    });
    expect(compacted.map((row) => [row.mediaId, row.position])).toEqual([
      [keepA, 0],
      [keepB, 1],
    ]);
    expect(await prisma.processedMediaEvent.count()).toBe(1);

    // The persistent tombstone prevents re-adding the deleted media.
    await expect(
      workingService.addAlbumMedia({
        albumId: album.albumId,
        callerId: TEST_USER_ID,
        mediaId: deletedMedia,
        bearerToken: 'token',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    expect(await prisma.albumMedia.count({ where: { mediaId: deletedMedia } })).toBe(0);
  });

  it('classifies malformed, unsupported and retryable media events deterministically', async () => {
    expect(await eventsService.ingestEvent(Buffer.from('{bad', 'utf8'), 0, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'INVALID_JSON',
    });
    expect(
      await eventsService.ingestEvent(
        eventBody(makeMediaEvent({ service: 'album-service' })),
        0,
        5,
      ),
    ).toEqual({ action: 'dlq', reasonCode: 'INVALID_EVENT' });

    const ignored = await eventsService.ingestEvent(
      eventBody(
        makeMediaEvent({
          eventType: 'media.uploaded',
          data: { mediaId: TEST_MEDIA_EVENT_MEDIA_ID, ownerId: TEST_USER_ID },
        }),
      ),
      0,
      5,
    );
    expect(ignored).toEqual({ action: 'ack', status: 'ignored' });
    expect(await prisma.processedMediaEvent.count()).toBe(0);

    const failingService = new MediaEventsService({
      log: silentLog,
      transact: async () => {
        throw new Error('database temporarily unavailable');
      },
    });
    const body = eventBody(makeMediaEvent());
    expect(await failingService.ingestEvent(body, 0, 2)).toEqual({
      action: 'retry',
      reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
    expect(await failingService.ingestEvent(body, 1, 2)).toEqual({
      action: 'retry',
      reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
    expect(await failingService.ingestEvent(body, 2, 2)).toEqual({
      action: 'dlq',
      reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
  });
});

describe('Media events consumer over real RabbitMQ (integration)', () => {
  const albumService = new AlbumService({ mediaClient, log: silentLog });
  const exchange = uniqueRabbitName('media.events');
  const queue = uniqueRabbitName('q.album-service.media-events');
  const dlq = getDlqName(queue);
  const maxRetries = 2;
  const retryQueues = Array.from({ length: maxRetries }, (_value, index) =>
    getRetryQueueName(queue, index + 1),
  );

  let connection: TestAmqpConnection;
  let channel: TestAmqpChannel;
  let consumer: MediaEventsConsumer | null = null;

  beforeAll(async () => {
    const rabbit = await connectTestRabbit();
    connection = rabbit.connection;
    channel = rabbit.channel;
  });

  afterEach(async () => {
    if (consumer) {
      await consumer.stop();
      consumer = null;
    }
  });

  afterAll(async () => {
    await deleteRabbitResources(channel, {
      exchange,
      queues: [queue, dlq, ...retryQueues],
    });
    await closeTestRabbit(connection, channel);
  });

  function createConsumer(
    overrides: Partial<MediaEventsConsumerOptions> = {},
  ): MediaEventsConsumer {
    return new MediaEventsConsumer({
      exchange,
      queue,
      bindingKey: 'media.deleted',
      prefetch: 5,
      maxRetries,
      retryBaseMs: 100,
      retryMaxMs: 200,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
      stopTimeoutMs: 2_000,
      log: silentLog,
      ...overrides,
    });
  }

  it('consumes a real media.deleted event, cleans membership atomically, and dead-letters malformed input', async () => {
    consumer = createConsumer();
    await consumer.start();
    expect(consumer.isReady()).toBe(true);

    const album = await albumService.createAlbum(TEST_USER_ID, { title: 'Consumer Album' });
    const deletedMedia = randomUUID();
    const keepA = randomUUID();
    const keepB = randomUUID();
    for (const mediaId of [keepA, deletedMedia, keepB]) {
      await albumService.addAlbumMedia({
        albumId: album.albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      });
    }
    const outboxBefore = await prisma.albumOutboxEvent.count();
    const deletedEvent = makeMediaEvent({
      data: {
        mediaId: deletedMedia,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:10:00.000Z',
      },
    });

    await publishConfirmed(
      channel,
      exchange,
      'media.deleted',
      eventBody(deletedEvent),
      {
        persistent: true,
        contentType: 'application/json',
        contentEncoding: 'utf-8',
        messageId: String(deletedEvent.eventId),
        correlationId: 'req-media-delete',
      },
    );

    await waitForCondition(
      async () =>
        (await prisma.albumMedia.count({ where: { mediaId: deletedMedia } })) === 0 &&
        (await prisma.processedMediaEvent.findUnique({
          where: { eventId: String(deletedEvent.eventId) },
        })) !== null,
      { description: 'consumer media.deleted cleanup' },
    );

    const remaining = await prisma.albumMedia.findMany({
      where: { albumId: album.albumId },
      orderBy: { position: 'asc' },
    });
    expect(remaining.map((row) => [row.mediaId, row.position])).toEqual([
      [keepA, 0],
      [keepB, 1],
    ]);
    expect(await prisma.albumOutboxEvent.count()).toBe(outboxBefore);
    expect(consumer.isReady()).toBe(true);

    // Malformed input is routed to this test's DLQ only after confirm, with a reason header.
    await publishConfirmed(channel, exchange, 'media.deleted', Buffer.from('{not-json'), {
      persistent: true,
      contentType: 'application/json',
      messageId: randomUUID(),
    });
    const dlqMessage = await getNextMessage(channel, dlq);
    expect(dlqMessage.content.toString('utf8')).toBe('{not-json');
    expect(dlqMessage.properties.headers).toMatchObject({
      'x-dlq-reason-code': 'INVALID_JSON',
    });

    // A well-formed but unsupported Media event is acknowledged and ignored.
    await publishConfirmed(
      channel,
      exchange,
      'media.deleted',
      eventBody(
        makeMediaEvent({
          eventType: 'media.uploaded',
          data: { mediaId: randomUUID(), ownerId: TEST_USER_ID },
        }),
      ),
      { persistent: true, contentType: 'application/json', messageId: randomUUID() },
    );
    // Ordering probe: a following valid event is processed, proving the prior message was consumed.
    const secondMedia = randomUUID();
    const secondAlbum = await albumService.createAlbum(TEST_USER_ID, { title: 'Second' });
    await albumService.addAlbumMedia({
      albumId: secondAlbum.albumId,
      callerId: TEST_USER_ID,
      mediaId: secondMedia,
      bearerToken: 'token',
    });
    const secondEvent = makeMediaEvent({
      data: {
        mediaId: secondMedia,
        ownerId: TEST_USER_ID,
        deletedAt: '2026-12-21T13:11:00.000Z',
      },
    });
    await publishConfirmed(channel, exchange, 'media.deleted', eventBody(secondEvent), {
      persistent: true,
      contentType: 'application/json',
      messageId: String(secondEvent.eventId),
    });
    await waitForCondition(
      async () =>
        (await prisma.albumMedia.count({ where: { albumId: secondAlbum.albumId } })) === 0,
      { description: 'second media.deleted cleanup' },
    );
    expect(await prisma.processedMediaEvent.count()).toBe(2);
    expect(await prisma.processedMediaEvent.findUnique({ where: { eventId: String(secondEvent.eventId) } })).not.toBeNull();
    await expectNoMessage(channel, queue);
  });

  it('routes retryable failures through a real .retry queue and then to the DLQ', async () => {
    const attempts: number[] = [];
    const decisionService = {
      ingestEvent: vi.fn(async (_body: Buffer, retryCount: number, max: number) => {
        attempts.push(retryCount);
        return retryCount >= max
          ? ({ action: 'dlq', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' } as const)
          : ({ action: 'retry', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' } as const);
      }),
    };
    consumer = createConsumer({ service: decisionService });
    await consumer.start();

    const message = makeMediaEvent();
    await publishConfirmed(channel, exchange, 'media.deleted', eventBody(message), {
      persistent: true,
      contentType: 'application/json',
      messageId: String(message.eventId),
    });

    const dlqMessage = await getNextMessage(channel, dlq, 8_000);
    expect(dlqMessage.content.toString('utf8')).toBe(eventBody(message).toString('utf8'));
    expect(dlqMessage.properties.headers).toMatchObject({
      'x-retry-count': maxRetries,
      'x-last-error-code': 'MEMBERSHIP_CLEANUP_DB_ERROR',
      'x-dlq-reason-code': 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
    expect(attempts).toEqual([0, 1, 2]);
    expect(await prisma.processedMediaEvent.count()).toBe(0);
  });
});
});

import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import {
  MediaEventsConsumer,
  type MediaEventsConsumerOptions,
} from '../../src/consumers/media-events.consumer';
import { getDlqName, getRetryQueueName } from '../../src/utils/retry';
import { AlbumService } from '../../src/services/album.service';
import { MediaEventsService } from '../../src/services/media-events.service';
import type { MediaValidationClient } from '../../src/services/media.client';
import { TEST_USER_ID } from '../helpers/auth';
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

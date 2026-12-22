import { describe, expect, it, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { reportingEventSchema } from '../../../reporting-service/src/events/reporting-events.schema';
import { config } from '../../src/config';
import {
  OutboxDispatcher,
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
} = {}): OutboxDispatcher {
  return new OutboxDispatcher({
    repository: outboxRepository,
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
    },
  });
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
});

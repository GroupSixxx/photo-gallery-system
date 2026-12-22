import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { afterAll, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { TargetEventsConsumer } from '../../src/consumers/target-events.consumer';
import { OutboxDispatcher } from '../../src/events/outbox-dispatcher';
import { prisma } from '../../src/lib/prisma';
import {
  closeEventPublisher,
  connectEventPublisher,
  publishSerializedEvent,
} from '../../src/lib/rabbitmq';
import { TargetEventsService } from '../../src/services/target-events.service';
import { getDlqName } from '../../src/utils/retry';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  cleanupConsumerQueues,
  closeTestQueueHandle,
  createTemporaryTestQueue,
  type TestRabbitMqHandle,
  waitForNamedQueueMessage,
  waitForQueueMessage,
} from '../helpers/rabbitmq';
import {
  buildAlbumDeletedEventBuffer,
  buildMediaDeletedEventBuffer,
} from '../helpers/target-events';

useIntegrationLifecycle();

async function publishToExchange(
  exchange: string,
  routingKey: string,
  body: Buffer,
): Promise<void> {
  const connection = await amqp.connect(config.RABBITMQ_URL, { timeout: 10_000 });
  const channel = await connection.createConfirmChannel();
  try {
    await channel.assertExchange(exchange, 'topic', { durable: true });
    await new Promise<void>((resolve, reject) => {
      channel.publish(
        exchange,
        routingKey,
        body,
        { persistent: true, contentType: 'application/json' },
        (err) => (err ? reject(err) : resolve()),
      );
    });
  } finally {
    await channel.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
}

describe('Target events consumer integration (PostgreSQL + RabbitMQ)', () => {
  const testRunSuffix = randomUUID().slice(0, 8);
  const albumQueue = `q.sharing-service.album-events.test.${testRunSuffix}`;
  const mediaQueue = `q.sharing-service.media-events.test.${testRunSuffix}`;
  const albumExchange = `${config.ALBUM_EVENTS_EXCHANGE}.${testRunSuffix}`;
  const mediaExchange = `${config.MEDIA_EVENTS_EXCHANGE}.${testRunSuffix}`;

  const createdConsumers: TargetEventsConsumer[] = [];
  let sharingQueueHandle: TestRabbitMqHandle | null = null;

  afterAll(async () => {
    await Promise.all(createdConsumers.map((c) => c.stop()));
    await closeTestQueueHandle(sharingQueueHandle);
    await closeEventPublisher();
    await cleanupConsumerQueues(config.RABBITMQ_URL, albumExchange, albumQueue, 2);
    await cleanupConsumerQueues(config.RABBITMQ_URL, mediaExchange, mediaQueue, 2);
  });

  it('revokes active shares, emits non-duplicate sharing.revoked outbox events cleanly without token leaks, and publishes via outbox', async () => {
    const albumId = randomUUID();
    const otherAlbumId = randomUUID();
    const ownerId = randomUUID();
    const share1Id = randomUUID();
    const share2Id = randomUUID();

    sharingQueueHandle = await createTemporaryTestQueue(config.RABBITMQ_EXCHANGE, 'sharing.#');
    await connectEventPublisher();

    await prisma.share.createMany({
      data: [
        {
          id: share1Id,
          resourceType: 'ALBUM',
          resourceId: albumId,
          ownerId,
          recipientUserId: randomUUID(),
          permission: 'VIEW',
          isPublic: false,
        },
        {
          id: share2Id,
          resourceType: 'ALBUM',
          resourceId: albumId,
          ownerId,
          recipientUserId: null,
          permission: 'COMMENT',
          isPublic: true,
          tokenHash: 'a'.repeat(64),
        },
        {
          id: randomUUID(),
          resourceType: 'ALBUM',
          resourceId: otherAlbumId,
          ownerId,
          recipientUserId: randomUUID(),
          permission: 'VIEW',
          isPublic: false,
        },
      ],
    });

    const consumer = new TargetEventsConsumer({
      resourceType: 'ALBUM',
      exchange: albumExchange,
      queue: albumQueue,
      bindingKey: 'album.deleted',
      maxRetries: 2,
      retryBaseMs: 50,
      retryMaxMs: 200,
    });
    createdConsumers.push(consumer);
    await consumer.start();

    const eventId = randomUUID();
    const buffer = buildAlbumDeletedEventBuffer({
      eventId,
      albumId,
      ownerId,
      correlationId: 'corr-del-1',
    });

    // Deliver twice to verify duplicate consumer delivery produces no duplicate revocation events
    await publishToExchange(albumExchange, 'album.deleted', buffer);
    await publishToExchange(albumExchange, 'album.deleted', buffer);

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const revoked = await prisma.share.count({
        where: { resourceType: 'ALBUM', resourceId: albumId, revokedAt: { not: null } },
      });
      const outboxCount = await prisma.sharingOutboxEvent.count();
      if (revoked === 2 && outboxCount === 2) {
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }

    // Small settle delay so duplicate message finishes idempotent handling
    await new Promise((r) => setTimeout(r, 150));

    const revokedCount = await prisma.share.count({
      where: { resourceType: 'ALBUM', resourceId: albumId, revokedAt: { not: null } },
    });
    expect(revokedCount).toBe(2);

    const untouched = await prisma.share.count({
      where: { resourceType: 'ALBUM', resourceId: otherAlbumId, revokedAt: null },
    });
    expect(untouched).toBe(1);

    const outboxRows = await prisma.sharingOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(outboxRows).toHaveLength(2);
    expect(outboxRows.map((r) => r.eventType)).toEqual(['sharing.revoked', 'sharing.revoked']);
    const revokedPayloadIds = outboxRows.map((r) => (r.payload as { shareId: string }).shareId);
    expect(new Set(revokedPayloadIds)).toEqual(new Set([share1Id, share2Id]));
    for (const row of outboxRows) {
      expect(row.correlationId).toBe('corr-del-1');
      expect(JSON.stringify(row.payload)).not.toMatch(/shareToken|tokenHash|aaaaaaaa/);
    }

    // Dispatch outbox events to RabbitMQ and verify published messages
    const dispatcher = new OutboxDispatcher({
      publisher: {
        ensureConnected: connectEventPublisher,
        publish: publishSerializedEvent,
      },
    });
    const dispatched = await dispatcher.runOnce();
    expect(dispatched.published).toBe(2);

    const m1 = JSON.parse((await waitForQueueMessage(sharingQueueHandle)).content.toString('utf8'));
    const m2 = JSON.parse((await waitForQueueMessage(sharingQueueHandle)).content.toString('utf8'));
    expect([m1.eventType, m2.eventType]).toEqual(['sharing.revoked', 'sharing.revoked']);

    const processed = await prisma.processedTargetEvent.findUnique({ where: { eventId } });
    expect(processed).not.toBeNull();
    expect(processed?.resourceId).toBe(albumId);
  });

  it('routes transient errors through retry queue before succeeding, emits sharing.revoked on media.deleted, and dead-letters invalid events', async () => {
    const mediaId = randomUUID();
    const ownerId = randomUUID();
    const shareId = randomUUID();
    await prisma.share.create({
      data: {
        id: shareId,
        resourceType: 'MEDIA',
        resourceId: mediaId,
        ownerId,
        recipientUserId: randomUUID(),
        permission: 'EDIT',
        isPublic: false,
      },
    });

    const realService = new TargetEventsService();
    let failedOnce = false;
    const flakyService: Pick<TargetEventsService, 'ingestEvent'> = {
      ingestEvent: async (rawBody, resourceType, retryCount, maxRetries) => {
        if (!failedOnce && rawBody.toString('utf8').includes(mediaId)) {
          failedOnce = true;
          return { action: 'retry', reasonCode: 'TARGET_CLEANUP_DB_ERROR' };
        }
        return realService.ingestEvent(rawBody, resourceType, retryCount, maxRetries);
      },
    };

    const consumer = new TargetEventsConsumer({
      resourceType: 'MEDIA',
      exchange: mediaExchange,
      queue: mediaQueue,
      bindingKey: 'media.deleted',
      maxRetries: 2,
      retryBaseMs: 80,
      retryMaxMs: 200,
      service: flakyService,
    });
    createdConsumers.push(consumer);
    await consumer.start();

    await publishToExchange(
      mediaExchange,
      'media.deleted',
      buildMediaDeletedEventBuffer({ mediaId, ownerId }),
    );

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const revoked = await prisma.share.count({
        where: { resourceType: 'MEDIA', resourceId: mediaId, revokedAt: { not: null } },
      });
      if (revoked === 1) {
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(failedOnce).toBe(true);
    expect(
      await prisma.share.count({
        where: { resourceType: 'MEDIA', resourceId: mediaId, revokedAt: { not: null } },
      }),
    ).toBe(1);

    const outbox = await prisma.sharingOutboxEvent.findMany();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.eventType).toBe('sharing.revoked');
    expect((outbox[0]?.payload as { shareId: string }).shareId).toBe(shareId);

    // Invalid payload routes straight to .dlq without emitting any outbox event
    await publishToExchange(mediaExchange, 'media.deleted', Buffer.from('{bad json', 'utf8'));

    const dlqMessage = await waitForNamedQueueMessage(
      config.RABBITMQ_URL,
      getDlqName(mediaQueue),
      5_000,
    );
    expect(dlqMessage.content.toString('utf8')).toBe('{bad json');
    expect(dlqMessage.properties.headers?.['x-dlq-reason-code']).toBe('INVALID_JSON');
  });
});

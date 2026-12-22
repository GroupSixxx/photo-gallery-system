import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { TargetEventsConsumer } from '../../src/consumers/target-events.consumer';
import { prisma } from '../../src/lib/prisma';
import { TargetEventsService } from '../../src/services/target-events.service';
import { getDlqName } from '../../src/utils/retry';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  cleanupConsumerQueues,
  waitForNamedQueueMessage,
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

  afterAll(async () => {
    await Promise.all(createdConsumers.map((c) => c.stop()));
    await cleanupConsumerQueues(config.RABBITMQ_URL, albumExchange, albumQueue, 2);
    await cleanupConsumerQueues(config.RABBITMQ_URL, mediaExchange, mediaQueue, 2);
  });

  it('revokes all active shares on album.deleted and handles duplicate deliveries idempotently', async () => {
    const albumId = randomUUID();
    const otherAlbumId = randomUUID();
    const ownerId = randomUUID();

    await prisma.share.createMany({
      data: [
        {
          id: randomUUID(),
          resourceType: 'ALBUM',
          resourceId: albumId,
          ownerId,
          recipientUserId: randomUUID(),
          permission: 'VIEW',
          isPublic: false,
        },
        {
          id: randomUUID(),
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
    const buffer = buildAlbumDeletedEventBuffer({ eventId, albumId, ownerId });

    await publishToExchange(albumExchange, 'album.deleted', buffer);
    await publishToExchange(albumExchange, 'album.deleted', buffer);

    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const revoked = await prisma.share.count({
        where: { resourceType: 'ALBUM', resourceId: albumId, revokedAt: { not: null } },
      });
      if (revoked === 2) {
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }

    const revokedCount = await prisma.share.count({
      where: { resourceType: 'ALBUM', resourceId: albumId, revokedAt: { not: null } },
    });
    expect(revokedCount).toBe(2);

    const untouched = await prisma.share.count({
      where: { resourceType: 'ALBUM', resourceId: otherAlbumId, revokedAt: null },
    });
    expect(untouched).toBe(1);

    const processed = await prisma.processedTargetEvent.findUnique({ where: { eventId } });
    expect(processed).not.toBeNull();
    expect(processed?.resourceId).toBe(albumId);
  });

  it('routes transient errors through retry queue before succeeding, and dead-letters exhausted/invalid events', async () => {
    const mediaId = randomUUID();
    const ownerId = randomUUID();
    await prisma.share.create({
      data: {
        id: randomUUID(),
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

    // Invalid payload routes straight to .dlq
    const dlqSpy = vi.fn();
    void dlqSpy;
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

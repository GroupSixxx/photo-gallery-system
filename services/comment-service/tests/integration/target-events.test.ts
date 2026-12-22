import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { TargetEventsConsumer } from '../../src/consumers/target-events.consumer';
import { prisma } from '../../src/lib/prisma';
import { CommentService } from '../../src/services/comment.service';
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

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Target deletion events integration (album.deleted & media.deleted)', () => {
  useIntegrationLifecycle();

  const cleanupTasks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanupTasks.length > 0) {
      const task = cleanupTasks.pop();
      await task?.();
    }
  });

  it('soft-deletes comments idempotently, records deletion tombstones, and blocks subsequent creates', async () => {
    const ownerId = randomUUID();
    const albumId = randomUUID();
    const mediaId = randomUUID();
    const unrelatedAlbumId = randomUUID();

    const commentService = new CommentService({
      targetClient: {
        validateTarget: async (input) => ({
          targetType: input.targetType,
          targetId: input.targetId,
          ownerId,
          status: input.targetType === 'MEDIA' ? 'READY' : undefined,
        }),
      },
    });

    await commentService.createComment({
      authorId: ownerId,
      bearerToken: 'token',
      targetType: 'ALBUM',
      targetId: albumId,
      parentId: null,
      content: 'Comment on deleted album',
    });
    await commentService.createComment({
      authorId: ownerId,
      bearerToken: 'token',
      targetType: 'MEDIA',
      targetId: mediaId,
      parentId: null,
      content: 'Comment on deleted media',
    });
    await commentService.createComment({
      authorId: ownerId,
      bearerToken: 'token',
      targetType: 'ALBUM',
      targetId: unrelatedAlbumId,
      parentId: null,
      content: 'Unrelated album comment survives',
    });

    const outboxBeforeCleanup = await prisma.commentOutboxEvent.count();
    expect(outboxBeforeCleanup).toBe(3);

    const eventsService = new TargetEventsService();
    const albumEventId = randomUUID();
    const mediaEventId = randomUUID();
    const albumEventBuf = buildAlbumDeletedEventBuffer({ eventId: albumEventId, albumId, ownerId });
    const mediaEventBuf = buildMediaDeletedEventBuffer({ eventId: mediaEventId, mediaId, ownerId });

    expect(await eventsService.ingestEvent(albumEventBuf, 'ALBUM', 0, 5)).toEqual({
      action: 'ack',
      outcome: 'applied',
    });
    expect(await eventsService.ingestEvent(albumEventBuf, 'ALBUM', 0, 5)).toEqual({
      action: 'ack',
      outcome: 'duplicate',
    });

    expect(await eventsService.ingestEvent(mediaEventBuf, 'MEDIA', 0, 5)).toEqual({
      action: 'ack',
      outcome: 'applied',
    });

    // Cleanup does not emit comment.deleted cascade events
    expect(await prisma.commentOutboxEvent.count()).toBe(3);

    const activeOnDeletedAlbum = await prisma.comment.count({
      where: { targetType: 'ALBUM', targetId: albumId, deletedAt: null },
    });
    const activeOnDeletedMedia = await prisma.comment.count({
      where: { targetType: 'MEDIA', targetId: mediaId, deletedAt: null },
    });
    const activeOnUnrelated = await prisma.comment.count({
      where: { targetType: 'ALBUM', targetId: unrelatedAlbumId, deletedAt: null },
    });

    expect(activeOnDeletedAlbum).toBe(0);
    expect(activeOnDeletedMedia).toBe(0);
    expect(activeOnUnrelated).toBe(1);

    // Tombstone blocks subsequent createComment even if targetClient still reports 200 transiently
    await expect(
      commentService.createComment({
        authorId: ownerId,
        bearerToken: 'token',
        targetType: 'MEDIA',
        targetId: mediaId,
        parentId: null,
        content: 'Should be blocked by tombstone',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('consumes real RabbitMQ media.deleted events, retries failures via .retry.N, and dead-letters exhausted/malformed events', async () => {
    const suffix = randomUUID().slice(0, 8);
    const exchange = `media.events.test.${suffix}`;
    const queue = `q.comment-service.media-events.test.${suffix}`;

    cleanupTasks.push(() => cleanupConsumerQueues(config.RABBITMQ_URL, exchange, queue, 2));

    let failCount = 0;
    const flakyService = new TargetEventsService({
      comments: {
        lockTarget: async () => undefined,
        softDeleteAllForTarget: async () => {
          failCount += 1;
          throw new Error('simulated transient DB outage');
        },
      },
    });

    const consumer = new TargetEventsConsumer({
      targetType: 'MEDIA',
      exchange,
      queue,
      bindingKey: 'media.deleted',
      maxRetries: 2,
      retryBaseMs: 60,
      retryMaxMs: 120,
      service: flakyService,
    });
    cleanupTasks.push(() => consumer.stop());

    await consumer.start();
    expect(consumer.isReady()).toBe(true);

    const conn = await amqp.connect(config.RABBITMQ_URL, { timeout: 10_000 });
    const ch = await conn.createConfirmChannel();
    cleanupTasks.push(async () => {
      await ch.close().catch(() => undefined);
      await conn.close().catch(() => undefined);
    });

    // 1. Malformed message goes directly to DLQ without retries
    ch.publish(exchange, 'media.deleted', Buffer.from('{bad', 'utf8'), { persistent: true });
    const dlqInvalid = await waitForNamedQueueMessage(
      config.RABBITMQ_URL,
      getDlqName(queue),
      5_000,
    );
    expect(dlqInvalid.properties.headers?.['x-dlq-reason-code']).toBe('INVALID_JSON');

    // 2. Failing DB call goes through retry.1 -> retry.2 -> dlq
    const mediaEvent = buildMediaDeletedEventBuffer();
    ch.publish(exchange, 'media.deleted', mediaEvent, { persistent: true });

    const dlqRetryExhausted = await waitForNamedQueueMessage(
      config.RABBITMQ_URL,
      getDlqName(queue),
      5_000,
    );
    expect(dlqRetryExhausted.properties.headers?.['x-retry-count']).toBe(2);
    expect(dlqRetryExhausted.properties.headers?.['x-dlq-reason-code']).toBe(
      'TARGET_CLEANUP_DB_ERROR',
    );
    expect(failCount).toBe(3);

    // 3. Verify normal cleanup consumer handles a real RabbitMQ album.deleted message cleanly
    const albumSuffix = randomUUID().slice(0, 8);
    const albumExchange = `album.events.test.${albumSuffix}`;
    const albumQueue = `q.comment-service.album-events.test.${albumSuffix}`;
    cleanupTasks.push(() => cleanupConsumerQueues(config.RABBITMQ_URL, albumExchange, albumQueue, 1));

    const albumId = randomUUID();
    const authorId = randomUUID();
    await prisma.comment.create({
      data: {
        id: randomUUID(),
        authorId,
        targetType: 'ALBUM',
        targetId: albumId,
        content: 'Will be cleaned via RabbitMQ',
      },
    });

    const albumConsumer = new TargetEventsConsumer({
      targetType: 'ALBUM',
      exchange: albumExchange,
      queue: albumQueue,
      bindingKey: 'album.deleted',
      maxRetries: 1,
    });
    cleanupTasks.push(() => albumConsumer.stop());

    await albumConsumer.start();
    ch.publish(
      albumExchange,
      'album.deleted',
      buildAlbumDeletedEventBuffer({ albumId, ownerId: authorId }),
      { persistent: true },
    );

    await waitForCondition(async () => {
      const active = await prisma.comment.count({
        where: { targetType: 'ALBUM', targetId: albumId, deletedAt: null },
      });
      return active === 0;
    });
  });
});

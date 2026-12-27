import { describe, expect, it, vi } from 'vitest';
import { TargetEventsConsumer } from '../../src/consumers/target-events.consumer';
import type { TargetEventsService } from '../../src/services/target-events.service';
import { getDlqName, getRetryQueueName } from '../../src/utils/retry';
import { FakeAmqpConnection, FakeConfirmChannel } from '../helpers/fake-amqp';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('TargetEventsConsumer', () => {
  it('declares exchange, queue, DLQ, and bounded retry queues on start', async () => {
    const channel = new FakeConfirmChannel();
    const connection = new FakeAmqpConnection(channel);
    const service = {
      ingestEvent: vi.fn(async () => ({ action: 'ack', outcome: 'applied' }) as const),
    } satisfies Pick<TargetEventsService, 'ingestEvent'>;

    const consumer = new TargetEventsConsumer({
      targetType: 'ALBUM',
      exchange: 'album.events.test',
      queue: 'q.comment-service.album-events.test',
      bindingKey: 'album.deleted',
      maxRetries: 3,
      prefetch: 5,
      service,
      connect: vi.fn(async () => connection as never),
    });

    await consumer.start();
    expect(consumer.isReady()).toBe(true);
    expect(channel.prefetchCount).toBe(5);
    expect(channel.assertedExchanges).toEqual([
      { exchange: 'album.events.test', type: 'topic', options: { durable: true } },
    ]);
    expect(channel.assertedQueues.map((q) => q.queue)).toEqual([
      getDlqName('q.comment-service.album-events.test'),
      'q.comment-service.album-events.test',
      getRetryQueueName('q.comment-service.album-events.test', 1),
      getRetryQueueName('q.comment-service.album-events.test', 2),
      getRetryQueueName('q.comment-service.album-events.test', 3),
    ]);

    channel.deliver(buildAlbumDeletedEventBuffer(), { deliveryTag: 42 });
    await flushMicrotasks();

    expect(channel.ackedTags).toEqual([42]);
    await consumer.stop();
    expect(consumer.isReady()).toBe(false);
    expect(channel.cancelled).toBe(true);
  });

  it('routes transient failures through numbered retry queues and dead-letters exhausted/invalid messages', async () => {
    const channel = new FakeConfirmChannel();
    const connection = new FakeAmqpConnection(channel);
    const service = {
      ingestEvent: vi
        .fn()
        .mockResolvedValueOnce({ action: 'retry', reasonCode: 'TARGET_CLEANUP_DB_ERROR' })
        .mockResolvedValueOnce({ action: 'dlq', reasonCode: 'INVALID_EVENT' }),
    } satisfies Pick<TargetEventsService, 'ingestEvent'>;

    const consumer = new TargetEventsConsumer({
      targetType: 'MEDIA',
      exchange: 'media.events.test',
      queue: 'q.comment-service.media-events.test',
      bindingKey: 'media.deleted',
      maxRetries: 2,
      retryBaseMs: 200,
      retryMaxMs: 2000,
      service,
      connect: vi.fn(async () => connection as never),
    });

    await consumer.start();

    channel.deliver(buildAlbumDeletedEventBuffer(), { deliveryTag: 1, headers: {} });
    await flushMicrotasks();

    expect(channel.publishedToQueues[0]?.queue).toBe(
      getRetryQueueName('q.comment-service.media-events.test', 1),
    );
    expect(channel.publishedToQueues[0]?.options.headers?.['x-retry-count']).toBe(1);
    expect(channel.ackedTags).toContain(1);

    channel.deliver(Buffer.from('bad'), { deliveryTag: 2, headers: { 'x-retry-count': 2 } });
    await flushMicrotasks();

    expect(channel.publishedToQueues[1]?.queue).toBe(
      getDlqName('q.comment-service.media-events.test'),
    );
    expect(channel.publishedToQueues[1]?.options.headers?.['x-dlq-reason-code']).toBe(
      'INVALID_EVENT',
    );
    expect(channel.ackedTags).toContain(2);

    await consumer.stop();
  });

  it('marks unready and drops active channel if retry/DLQ publish fails', async () => {
    const channel = new FakeConfirmChannel();
    channel.confirmError = new Error('broker nack');
    const connection = new FakeAmqpConnection(channel);
    const service = {
      ingestEvent: vi.fn(async () => ({ action: 'dlq', reasonCode: 'INVALID_JSON' }) as const),
    } satisfies Pick<TargetEventsService, 'ingestEvent'>;

    const consumer = new TargetEventsConsumer({
      targetType: 'ALBUM',
      exchange: 'album.events.test',
      queue: 'q.comment-service.album-events.drop',
      bindingKey: 'album.deleted',
      reconnectBaseMs: 5_000,
      service,
      connect: vi.fn(async () => connection as never),
    });

    await consumer.start();
    channel.deliver(Buffer.from('{'), { deliveryTag: 7 });
    await flushMicrotasks();

    expect(channel.ackedTags).toEqual([]);
    expect(consumer.isReady()).toBe(false);
    await consumer.stop();
  });
});

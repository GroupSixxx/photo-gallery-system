import { describe, expect, it, vi } from 'vitest';
import {
  SHARING_ALBUM_EVENTS_QUEUE,
  TargetEventsConsumer,
} from '../../src/consumers/target-events.consumer';
import { ALBUM_DELETED_EVENT } from '../../src/events/target-events.schema';
import { FakeAmqpConnection, FakeConfirmChannel } from '../helpers/fake-amqp';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('TargetEventsConsumer unit behavior', () => {
  it('asserts exchange, main queue, DLQ, and retry topology and stops cleanly', async () => {
    const channel = new FakeConfirmChannel();
    const connection = new FakeAmqpConnection(channel);

    const consumer = new TargetEventsConsumer({
      resourceType: 'ALBUM',
      exchange: 'album.events.test',
      queue: SHARING_ALBUM_EVENTS_QUEUE,
      bindingKey: ALBUM_DELETED_EVENT,
      prefetch: 5,
      maxRetries: 3,
      service: {
        ingestEvent: vi.fn().mockResolvedValue({ action: 'ack', outcome: 'applied' }),
      },
      connect: (async () => connection) as never,
    });

    await consumer.start();
    expect(consumer.isReady()).toBe(true);
    expect(channel.prefetchCount).toBe(5);
    expect(channel.bindings).toEqual([
      {
        queue: SHARING_ALBUM_EVENTS_QUEUE,
        exchange: 'album.events.test',
        pattern: ALBUM_DELETED_EVENT,
      },
    ]);
    expect(channel.assertedQueues.map((q) => q.queue)).toEqual([
      `${SHARING_ALBUM_EVENTS_QUEUE}.dlq`,
      SHARING_ALBUM_EVENTS_QUEUE,
      `${SHARING_ALBUM_EVENTS_QUEUE}.retry.1`,
      `${SHARING_ALBUM_EVENTS_QUEUE}.retry.2`,
      `${SHARING_ALBUM_EVENTS_QUEUE}.retry.3`,
    ]);

    await consumer.stop();
    expect(consumer.isReady()).toBe(false);
    expect(channel.cancelled).toBe(true);
    expect(channel.closed).toBe(true);
    expect(connection.closed).toBe(true);
  });

  it('routes messages according to ack, retry, and dlq decisions', async () => {
    const channel = new FakeConfirmChannel();
    const connection = new FakeAmqpConnection(channel);
    const ingestEvent = vi
      .fn()
      .mockResolvedValueOnce({ action: 'ack', outcome: 'applied' })
      .mockResolvedValueOnce({ action: 'retry', reasonCode: 'TARGET_CLEANUP_DB_ERROR' })
      .mockResolvedValueOnce({ action: 'dlq', reasonCode: 'INVALID_EVENT' });

    const consumer = new TargetEventsConsumer({
      resourceType: 'ALBUM',
      exchange: 'album.events.test',
      queue: SHARING_ALBUM_EVENTS_QUEUE,
      bindingKey: ALBUM_DELETED_EVENT,
      maxRetries: 3,
      retryBaseMs: 100,
      retryMaxMs: 1000,
      service: { ingestEvent },
      connect: (async () => connection) as never,
    });

    await consumer.start();

    channel.deliver(buildAlbumDeletedEventBuffer(), { deliveryTag: 1 });
    await flushMicrotasks();
    expect(channel.ackedTags).toEqual([1]);

    channel.deliver(buildAlbumDeletedEventBuffer(), { deliveryTag: 2, messageId: 'm-2' });
    await flushMicrotasks();
    expect(channel.publishedToQueues[0]?.queue).toBe(`${SHARING_ALBUM_EVENTS_QUEUE}.retry.1`);
    expect(channel.publishedToQueues[0]?.options.headers).toMatchObject({
      'x-retry-count': 1,
      'x-last-error-code': 'TARGET_CLEANUP_DB_ERROR',
    });
    expect(channel.ackedTags).toEqual([1, 2]);

    channel.deliver(Buffer.from('bad', 'utf8'), { deliveryTag: 3, messageId: 'm-3' });
    await flushMicrotasks();
    expect(channel.publishedToQueues[1]?.queue).toBe(`${SHARING_ALBUM_EVENTS_QUEUE}.dlq`);
    expect(channel.ackedTags).toEqual([1, 2, 3]);

    await consumer.stop();
  });
});

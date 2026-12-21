import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serializeOutboxEvent } from '../../src/events/envelope';
import { AUTH_EVENT_TYPES } from '../../src/events/types';

const { connectMock } = vi.hoisted(() => ({ connectMock: vi.fn() }));

vi.mock('amqplib', () => ({ connect: connectMock }));

import {
  closeEventPublisher,
  connectEventPublisher,
  isEventPublisherReady,
  publishSerializedEvent,
} from '../../src/lib/rabbitmq';

type ConfirmCallback = (error?: Error) => void;

class FakeConfirmChannel extends EventEmitter {
  pending: ConfirmCallback[] = [];
  published: Array<{
    exchange: string;
    routingKey: string;
    content: Buffer;
    options: Record<string, unknown>;
  }> = [];
  assertExchange = vi.fn(async () => ({ exchange: 'auth.events' }));

  publish = vi.fn(
    (
      exchange: string,
      routingKey: string,
      content: Buffer,
      options: Record<string, unknown>,
      callback: ConfirmCallback,
    ): boolean => {
      this.published.push({ exchange, routingKey, content, options });
      this.pending.push(callback);
      return true;
    },
  );

  confirmNext(): void {
    const callback = this.pending.shift();
    callback?.();
  }

  close = vi.fn(async () => {
    const pending = this.pending;
    this.pending = [];
    for (const callback of pending) {
      callback(new Error('channel closed'));
    }
    this.emit('close');
  });
}

class FakeConnection extends EventEmitter {
  channel = new FakeConfirmChannel();
  createConfirmChannel = vi.fn(async () => this.channel);
  close = vi.fn(async () => {
    this.emit('close');
  });
}

const serialized = serializeOutboxEvent({
  eventId: 'f1d2c3b4-1111-4222-8333-444455556666',
  eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
  eventVersion: 1,
  occurredAt: new Date('2026-12-21T12:00:00.000Z'),
  payload: {
    userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
    email: 'alice@example.com',
    registeredAt: '2026-12-21T12:00:00.000Z',
  },
});

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('RabbitMQ confirm-channel publisher', () => {
  beforeEach(async () => {
    connectMock.mockReset();
    await closeEventPublisher();
  });

  it('connects, asserts the durable topic exchange and resolves only after confirm', async () => {
    const conn = new FakeConnection();
    connectMock.mockResolvedValue(conn);

    await connectEventPublisher();
    expect(isEventPublisherReady()).toBe(true);
    expect(conn.channel.assertExchange).toHaveBeenCalledWith('auth.events.test', 'topic', {
      durable: true,
    });

    let settled = false;
    const publishPromise = publishSerializedEvent(serialized, { confirmTimeoutMs: 500 }).then(
      () => {
        settled = true;
      },
    );
    await wait(5);
    expect(settled).toBe(false);
    expect(conn.channel.published).toHaveLength(1);
    expect(conn.channel.published[0]).toMatchObject({
      exchange: 'auth.events.test',
      routingKey: 'auth.user.registered',
      options: {
        persistent: true,
        contentType: 'application/json',
        contentEncoding: 'utf-8',
        messageId: serialized.envelope.eventId,
        type: 'auth.user.registered',
        appId: 'auth-service',
      },
    });

    conn.channel.confirmNext();
    await publishPromise;
    expect(settled).toBe(true);
    await closeEventPublisher();
    expect(isEventPublisherReady()).toBe(false);
  });

  it('rejects a confirm timeout, tears down the channel and reconnects for the next publish', async () => {
    const firstConnection = new FakeConnection();
    const secondConnection = new FakeConnection();
    connectMock.mockResolvedValueOnce(firstConnection).mockResolvedValueOnce(secondConnection);

    await connectEventPublisher();
    await expect(
      publishSerializedEvent(serialized, { confirmTimeoutMs: 20 }),
    ).rejects.toThrow(/timed out/);

    await wait(10);
    expect(isEventPublisherReady()).toBe(false);
    expect(firstConnection.channel.close).toHaveBeenCalled();
    expect(firstConnection.close).toHaveBeenCalled();

    const retry = publishSerializedEvent(serialized, { confirmTimeoutMs: 500 });
    await vi.waitFor(() => {
      expect(secondConnection.channel.published).toHaveLength(1);
    });
    secondConnection.channel.confirmNext();
    await expect(retry).resolves.toBeUndefined();
    expect(connectMock).toHaveBeenCalledTimes(2);
  });

  it('rejects an in-flight confirm when the publisher is closed during shutdown', async () => {
    const conn = new FakeConnection();
    connectMock.mockResolvedValue(conn);
    await connectEventPublisher();

    const publishPromise = publishSerializedEvent(serialized, { confirmTimeoutMs: 1_000 });
    await wait(5);
    await closeEventPublisher();

    await expect(publishPromise).rejects.toThrow(/channel closed/);
    expect(isEventPublisherReady()).toBe(false);
    expect(conn.close).toHaveBeenCalled();
  });

  it('rejects immediately and clears readiness when the broker connection closes', async () => {
    const conn = new FakeConnection();
    connectMock.mockResolvedValue(conn);
    await connectEventPublisher();
    expect(isEventPublisherReady()).toBe(true);

    conn.emit('close');
    expect(isEventPublisherReady()).toBe(false);

    const reconnect = new FakeConnection();
    connectMock.mockResolvedValueOnce(reconnect);
    const publishPromise = publishSerializedEvent(serialized, { confirmTimeoutMs: 500 });
    await vi.waitFor(() => {
      expect(reconnect.channel.published).toHaveLength(1);
    });
    reconnect.channel.confirmNext();
    await expect(publishPromise).resolves.toBeUndefined();
  });
});

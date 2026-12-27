import { EventEmitter } from 'node:events';
import type * as amqp from 'amqplib';

export interface PublishedToQueueCall {
  queue: string;
  body: Buffer;
  options: amqp.Options.Publish;
}

export interface AssertedQueue {
  queue: string;
  options: amqp.Options.AssertQueue | undefined;
}

export class FakeConfirmChannel extends EventEmitter {
  readonly assertedExchanges: Array<{
    exchange: string;
    type: string;
    options: amqp.Options.AssertExchange | undefined;
  }> = [];
  readonly assertedQueues: AssertedQueue[] = [];
  readonly bindings: Array<{ queue: string; exchange: string; pattern: string }> = [];
  readonly publishedToQueues: PublishedToQueueCall[] = [];
  readonly ackedTags: number[] = [];
  prefetchCount: number | null = null;
  consumerTag = 'fake-consumer-tag';
  cancelled = false;
  closed = false;
  confirmError: Error | null = null;
  private messageHandler: ((msg: amqp.ConsumeMessage | null) => void) | null = null;

  async prefetch(count: number): Promise<void> {
    this.prefetchCount = count;
  }

  async assertExchange(
    exchange: string,
    type: string,
    options?: amqp.Options.AssertExchange,
  ): Promise<{ exchange: string }> {
    this.assertedExchanges.push({ exchange, type, options });
    return { exchange };
  }

  async assertQueue(
    queue: string,
    options?: amqp.Options.AssertQueue,
  ): Promise<{ queue: string; messageCount: number; consumerCount: number }> {
    this.assertedQueues.push({ queue, options });
    return { queue, messageCount: 0, consumerCount: 0 };
  }

  async bindQueue(queue: string, exchange: string, pattern: string): Promise<void> {
    this.bindings.push({ queue, exchange, pattern });
  }

  async consume(
    _queue: string,
    onMessage: (msg: amqp.ConsumeMessage | null) => void,
  ): Promise<{ consumerTag: string }> {
    this.messageHandler = onMessage;
    return { consumerTag: this.consumerTag };
  }

  async cancel(consumerTag: string): Promise<void> {
    if (consumerTag === this.consumerTag) {
      this.cancelled = true;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.emit('close');
  }

  ack(message: amqp.Message): void {
    this.ackedTags.push(message.fields.deliveryTag);
  }

  sendToQueue(
    queue: string,
    content: Buffer,
    options: amqp.Options.Publish,
    callback?: (err: unknown) => void,
  ): boolean {
    this.publishedToQueues.push({ queue, body: content, options });
    queueMicrotask(() => {
      callback?.(this.confirmError);
    });
    return true;
  }

  deliver(
    content: Buffer,
    overrides: {
      deliveryTag?: number;
      headers?: Record<string, unknown>;
      messageId?: string;
      correlationId?: string;
    } = {},
  ): amqp.ConsumeMessage {
    const msg = {
      content,
      fields: {
        deliveryTag: overrides.deliveryTag ?? 1,
        redelivered: false,
        exchange: 'album.events.test',
        routingKey: 'album.deleted',
      },
      properties: {
        contentType: 'application/json',
        contentEncoding: 'utf-8',
        headers: overrides.headers ?? {},
        deliveryMode: 2,
        priority: undefined,
        correlationId: overrides.correlationId,
        replyTo: undefined,
        expiration: undefined,
        messageId: overrides.messageId ?? 'msg-1',
        timestamp: undefined,
        type: undefined,
        userId: undefined,
        appId: undefined,
        clusterId: undefined,
      },
    } as unknown as amqp.ConsumeMessage;

    this.messageHandler?.(msg);
    return msg;
  }
}

export class FakeAmqpConnection extends EventEmitter {
  readonly channel: FakeConfirmChannel;
  closed = false;

  constructor(channel = new FakeConfirmChannel()) {
    super();
    this.channel = channel;
  }

  async createConfirmChannel(): Promise<FakeConfirmChannel> {
    return this.channel;
  }

  async close(): Promise<void> {
    this.closed = true;
    this.emit('close');
  }
}

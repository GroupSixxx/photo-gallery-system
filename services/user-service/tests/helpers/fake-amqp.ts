import { EventEmitter } from 'node:events';
import type {
  ChannelModel,
  ConfirmChannel,
  ConsumeMessage,
  Options,
  Replies,
} from 'amqplib';
import { vi } from 'vitest';

export type SendToQueueCallback = (error: unknown, ok?: Replies.Empty) => void;

export interface PendingConfirm {
  queue: string;
  callback: SendToQueueCallback;
}

export class FakeChannel extends EventEmitter {
  closed = false;
  autoConfirm = false;
  autoConfirmError: unknown = null;
  consumeGate: Promise<void> | null = null;
  messageCallback: ((msg: ConsumeMessage | null) => void) | null = null;
  consumedOptions: Options.Consume | undefined;
  sent: Array<{ queue: string; content: Buffer; options: Options.Publish | undefined }> = [];
  pendingConfirms: PendingConfirm[] = [];

  ack = vi.fn();
  nack = vi.fn();
  cancel = vi.fn(async (consumerTag: string) => {
    this.messageCallback = null;
    return { consumerTag };
  });
  close = vi.fn(async () => {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.emit('close');
  });
  prefetch = vi.fn(async () => ({}));
  assertExchange = vi.fn(async (exchange: string) => ({ exchange }));
  assertQueue = vi.fn(async (queue: string) => ({
    queue,
    messageCount: 0,
    consumerCount: 0,
  }));
  bindQueue = vi.fn(async () => ({}));
  consume = vi.fn(
    async (
      queue: string,
      callback: (msg: ConsumeMessage | null) => void,
      options?: Options.Consume,
    ) => {
      if (this.consumeGate) {
        await this.consumeGate;
      }
      this.messageCallback = callback;
      this.consumedOptions = options;
      return { consumerTag: `consumer-${queue}` };
    },
  );
  sendToQueue = vi.fn(
    (
      queue: string,
      content: Buffer,
      options?: Options.Publish,
      callback?: SendToQueueCallback,
    ) => {
      this.sent.push({ queue, content, options });
      if (callback) {
        if (this.autoConfirm) {
          callback(this.autoConfirmError);
        } else {
          this.pendingConfirms.push({ queue, callback });
        }
      }
      return true;
    },
  );

  confirmNext(error: unknown = null): void {
    const pending = this.pendingConfirms.shift();
    if (!pending) {
      throw new Error('No pending publisher confirm');
    }
    pending.callback(error);
  }

  simulateClose(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.emit('close');
  }

  deliver(message: ConsumeMessage): void {
    if (!this.messageCallback) {
      throw new Error('Channel is not consuming');
    }
    this.messageCallback(message);
  }

  asConfirmChannel(): ConfirmChannel {
    return this as unknown as ConfirmChannel;
  }
}

export class FakeConnection extends EventEmitter {
  closed = false;
  channel = new FakeChannel();
  serverProperties = {};

  createConfirmChannel = vi.fn(async () => this.channel.asConfirmChannel());
  close = vi.fn(async () => {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.emit('close');
  });

  simulateClose(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.emit('close');
  }

  asChannelModel(): ChannelModel {
    return this as unknown as ChannelModel;
  }
}

export function makeTestMessage(
  body: Buffer,
  headers?: Record<string, unknown>,
): ConsumeMessage {
  return {
    content: body,
    fields: {
      deliveryTag: 1,
      redelivered: false,
      exchange: 'auth.events.test',
      routingKey: 'auth.user.registered',
      consumerTag: 'consumer-test',
    },
    properties: {
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      headers: headers ?? {},
      deliveryMode: 2,
      priority: undefined,
      correlationId: undefined,
      replyTo: undefined,
      expiration: undefined,
      messageId: 'message-test-1',
      timestamp: undefined,
      type: 'auth.user.registered',
      userId: undefined,
      appId: 'auth-service',
      clusterId: undefined,
    },
  } as unknown as ConsumeMessage;
}

export function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export async function flushAsync(turns = 4): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve();
  }
}

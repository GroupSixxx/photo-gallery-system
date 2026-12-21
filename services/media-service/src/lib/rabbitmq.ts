import * as amqp from 'amqplib';
import { config } from '../config';
import type { SerializedOutboxEvent } from '../events/envelope';
import { logger } from './logger';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

const CONNECT_TIMEOUT_MS = 10_000;

let connection: AmqpConnection | null = null;
let channel: AmqpConfirmChannel | null = null;
let connectPromise: Promise<void> | null = null;
let connectionEpoch = 0;

async function safeCloseConnection(conn: AmqpConnection): Promise<void> {
  try {
    await conn.close();
  } catch {
    // Already closing or closed.
  }
}

async function safeCloseChannel(ch: AmqpConfirmChannel): Promise<void> {
  try {
    await ch.close();
  } catch {
    // Already closing or closed.
  }
}

export async function connectEventPublisher(): Promise<void> {
  if (channel && connection) {
    return;
  }
  if (connectPromise) {
    return connectPromise;
  }

  const epoch = connectionEpoch;
  const promise = (async () => {
    const conn = await amqp.connect(config.RABBITMQ_URL, { timeout: CONNECT_TIMEOUT_MS });
    let ch: AmqpConfirmChannel | null = null;
    let closed = false;

    conn.on('error', (error: Error) => {
      logger.warn('RabbitMQ connection error', { reason: error.message });
    });
    conn.on('close', () => {
      closed = true;
      if (connection === conn) {
        connection = null;
        channel = null;
      }
      if (ch && channel === ch) {
        channel = null;
      }
      logger.warn('RabbitMQ connection closed');
    });

    try {
      ch = await conn.createConfirmChannel();
      ch.on('error', (error: Error) => {
        logger.warn('RabbitMQ channel error', { reason: error.message });
      });
      ch.on('close', () => {
        const wasCurrent = channel === ch || connection === conn;
        if (ch && channel === ch) {
          channel = null;
        }
        if (connection === conn) {
          connection = null;
        }
        if (wasCurrent && !closed) {
          closed = true;
          void safeCloseConnection(conn);
        }
        logger.warn('RabbitMQ channel closed');
      });

      await ch.assertExchange(config.RABBITMQ_EXCHANGE, 'topic', { durable: true });

      if (epoch !== connectionEpoch || closed) {
        throw new Error('RabbitMQ publisher was closed while connecting');
      }

      connection = conn;
      channel = ch;
    } catch (error) {
      if (ch) {
        await safeCloseChannel(ch);
      }
      if (!closed) {
        await safeCloseConnection(conn);
      }
      throw error;
    }
  })();

  connectPromise = promise;
  try {
    await promise;
  } finally {
    if (connectPromise === promise) {
      connectPromise = null;
    }
  }
}

export function isEventPublisherReady(): boolean {
  return channel !== null;
}

export async function publishSerializedEvent(
  event: SerializedOutboxEvent,
  options: { confirmTimeoutMs?: number } = {},
): Promise<void> {
  const confirmTimeoutMs = options.confirmTimeoutMs ?? config.OUTBOX_CONFIRM_TIMEOUT_MS;

  if (!channel) {
    await connectEventPublisher();
  }
  const ch = channel;
  if (!ch) {
    throw new Error('RabbitMQ publisher is not connected');
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;

    const finish = (error?: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } else {
        resolve();
      }
    };

    const timer = setTimeout(() => {
      finish(new Error(`RabbitMQ publisher confirm timed out after ${confirmTimeoutMs}ms`));
      if (channel === ch) {
        channel = null;
      }
      const conn = connection;
      connection = null;
      void safeCloseChannel(ch);
      if (conn) {
        void safeCloseConnection(conn);
      }
    }, confirmTimeoutMs);
    timer.unref?.();

    try {
      ch.publish(
        config.RABBITMQ_EXCHANGE,
        event.routingKey,
        event.body,
        {
          persistent: true,
          contentType: 'application/json',
          contentEncoding: 'utf-8',
          messageId: event.envelope.eventId,
          appId: event.envelope.service,
          type: event.envelope.eventType,
          timestamp: Math.floor(Date.parse(event.envelope.occurredAt) / 1000),
          ...(event.envelope.correlationId ? { correlationId: event.envelope.correlationId } : {}),
        },
        (err) => {
          if (err) {
            finish(err);
          } else {
            finish();
          }
        },
      );
    } catch (error) {
      finish(error);
    }
  });
}

export async function closeEventPublisher(): Promise<void> {
  connectionEpoch += 1;
  const ch = channel;
  const conn = connection;
  channel = null;
  connection = null;
  if (ch) {
    await safeCloseChannel(ch);
  }
  if (conn) {
    await safeCloseConnection(conn);
  }
}

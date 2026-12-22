import * as amqp from 'amqplib';
import { config } from '../config';
import type { SerializedOutboxEvent } from '../events/envelope';
import { logger } from './logger';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

/**
 * RabbitMQ domain-event publisher for the Album Service.
 *
 * A single durable topic exchange (`album.events` by default) is published to
 * on a confirm channel. Every outbox event is sent as a persistent JSON
 * message whose `messageId` is the stable outbox `eventId`. `publishSerializedEvent`
 * resolves only after the broker confirms the message; failures, connection
 * closes and confirm timeouts reject the promise so the outbox dispatcher can
 * retain and retry the row.
 *
 * Delivery is at-least-once: a crash after the broker confirms but before the
 * outbox row is marked PUBLISHED causes a duplicate publish with the same
 * eventId. Consumers must deduplicate by `eventId`.
 */

const CONNECT_TIMEOUT_MS = 10_000;

let connection: AmqpConnection | null = null;
let channel: AmqpConfirmChannel | null = null;
let connectPromise: Promise<void> | null = null;
let connectionEpoch = 0;

async function safeCloseConnection(conn: AmqpConnection): Promise<void> {
  try {
    await conn.close();
  } catch {
    // Already closed or closing; nothing to do.
  }
}

async function safeCloseChannel(ch: AmqpConfirmChannel): Promise<void> {
  try {
    await ch.close();
  } catch {
    // Already closed or closing; nothing to do.
  }
}

export interface PublishEventOptions {
  confirmTimeoutMs?: number;
}

/** Open the AMQP connection, confirm channel and assert the durable exchange. */
export async function connectEventPublisher(): Promise<void> {
  if (channel && connection) {
    return;
  }
  if (connectPromise) {
    return connectPromise;
  }

  const epoch = connectionEpoch;
  const promise = (async () => {
    const conn = await amqp.connect(config.RABBITMQ_URL, {
      timeout: CONNECT_TIMEOUT_MS,
    });
    let ch: AmqpConfirmChannel | null = null;
    let closed = false;

    conn.on('error', (error: Error) => {
      logger.warn('RabbitMQ publisher connection error', { reason: error.message });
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
      logger.warn('RabbitMQ publisher connection closed');
    });

    try {
      ch = await conn.createConfirmChannel();
      ch.on('error', (error: Error) => {
        logger.warn('RabbitMQ publisher channel error', { reason: error.message });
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
        logger.warn('RabbitMQ publisher channel closed');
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

/**
 * Publish one pre-serialized outbox event and await its publisher confirm.
 *
 * Rejects on connection loss, broker nack, confirm timeout or shutdown. On
 * timeout the channel/connection is torn down so a late confirm can never be
 * mistaken for success on later messages; the dispatcher reconnects lazily.
 */
export async function publishSerializedEvent(
  event: SerializedOutboxEvent,
  options: PublishEventOptions = {},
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
      const conn = connection;
      if (channel === ch) {
        channel = null;
        if (connection === conn) {
          connection = null;
        }
      }
      void (async () => {
        await safeCloseChannel(ch);
        if (conn) {
          await safeCloseConnection(conn);
        }
      })();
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
        (error) => {
          if (error) {
            finish(error instanceof Error ? error : new Error(String(error)));
          } else {
            finish();
          }
        },
      );
    } catch (error) {
      finish(error);
    }
  });

  logger.info('Album domain event published', {
    eventType: event.envelope.eventType,
    eventId: event.envelope.eventId,
  });
}

/** Gracefully close the publisher during shutdown or in tests. */
export async function closeEventPublisher(): Promise<void> {
  connectionEpoch += 1;
  const conn = connection;
  const ch = channel;
  const pendingConnect = connectPromise;
  connection = null;
  channel = null;

  if (ch) {
    await safeCloseChannel(ch);
  }
  if (conn) {
    await safeCloseConnection(conn);
  }
  if (pendingConnect) {
    try {
      await pendingConnect;
    } catch {
      // A connection refused during shutdown is expected.
    }
  }
}

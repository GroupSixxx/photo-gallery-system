import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { config } from '../config';
import { logger } from './logger';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

/**
 * RabbitMQ domain-event publisher.
 *
 * Design choice: a single topic exchange (`auth.events`) with durable
 * messages published on a confirm channel. Publishing happens after the
 * database transaction commits and is best-effort: a publish failure is logged
 * and returns `false`, but it never fails the already-committed auth request.
 *
 * This is NOT a transactional outbox. If the process crashes between the DB
 * commit and the broker confirm, the event can be lost; consumers must be
 * idempotent and reconcile through REST where needed. This limitation is
 * documented in services/auth-service/README.md.
 */

let connection: AmqpConnection | null = null;
let channel: AmqpConfirmChannel | null = null;
let connectPromise: Promise<void> | null = null;

export interface DomainEventEnvelope<T> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: 'auth-service';
  version: 1;
  data: T;
}

/** Open the AMQP connection, confirm channel and assert the durable exchange. */
export async function connectEventPublisher(): Promise<void> {
  if (channel) {
    return;
  }
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    const conn = await amqp.connect(config.RABBITMQ_URL);
    conn.on('error', (error: Error) => {
      logger.warn('RabbitMQ connection error', { reason: error.message });
    });
    conn.on('close', () => {
      connection = null;
      channel = null;
      logger.warn('RabbitMQ connection closed');
    });

    const ch = await conn.createConfirmChannel();
    ch.on('error', (error: Error) => {
      logger.warn('RabbitMQ channel error', { reason: error.message });
    });
    await ch.assertExchange(config.RABBITMQ_EXCHANGE, 'topic', { durable: true });

    connection = conn;
    channel = ch;
  })();

  try {
    await connectPromise;
  } finally {
    connectPromise = null;
  }
}

/** True when a confirm channel is ready to publish. */
export function isEventPublisherReady(): boolean {
  return channel !== null;
}

/**
 * Publish one domain event with publisher confirms.
 * Never throws: returns false (and logs) when the broker is unavailable.
 */
export async function publishEvent<T>(
  eventType: string,
  data: T,
): Promise<boolean> {
  let ch = channel;
  if (!ch) {
    // Lazy reconnection: if the broker was unavailable at startup or the
    // connection dropped, try once more before giving up on this event.
    try {
      await connectEventPublisher();
      ch = channel;
    } catch {
      ch = null;
    }
  }
  if (!ch) {
    logger.warn('RabbitMQ publisher not ready; event not published', { eventType });
    return false;
  }

  const envelope: DomainEventEnvelope<T> = {
    eventId: randomUUID(),
    eventType,
    occurredAt: new Date().toISOString(),
    service: 'auth-service',
    version: 1,
    data,
  };

  try {
    ch.publish(
      config.RABBITMQ_EXCHANGE,
      eventType,
      Buffer.from(JSON.stringify(envelope), 'utf8'),
      {
        persistent: true,
        contentType: 'application/json',
        contentEncoding: 'utf-8',
        messageId: envelope.eventId,
        timestamp: Math.floor(Date.now() / 1000),
        type: eventType,
        appId: 'auth-service',
      },
    );
    await ch.waitForConfirms();
    logger.info('Domain event published', { eventType, eventId: envelope.eventId });
    return true;
  } catch (error) {
    logger.error('Failed to publish domain event', {
      eventType,
      eventId: envelope.eventId,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return false;
  }
}

/** Gracefully close the publisher during shutdown. */
export async function closeEventPublisher(): Promise<void> {
  const conn = connection;
  connection = null;
  channel = null;
  if (conn) {
    try {
      await conn.close();
    } catch {
      // Connection may already be closed; nothing to do during shutdown.
    }
  }
}

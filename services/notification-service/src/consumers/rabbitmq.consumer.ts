import * as amqp from 'amqplib';
import { config } from '../config';
import { logger } from '../lib/logger';
import {
  notificationService,
  type NotificationLifecycleEvent,
} from '../services/notification.service';
import {
  computeRetryDelayMs,
  getDlqName,
  getRetryCount,
  getRetryQueueName,
} from '../utils/retry';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

interface QueueBinding {
  exchange: string;
  queue: string;
  routingKeys: string[];
}

// D-12 ownership split: never bind auth verification/reset triggers here.
const SUBSCRIPTIONS: QueueBinding[] = [
  {
    exchange: 'media.events',
    queue: 'q.notification-service.media-events',
    routingKeys: ['media.processing_completed', 'media.processing_failed'],
  },
  {
    exchange: 'album.events',
    queue: 'q.notification-service.album-events',
    routingKeys: ['album.media_added'],
  },
  {
    exchange: 'sharing.events',
    queue: 'q.notification-service.sharing-events',
    routingKeys: ['sharing.created', 'sharing.revoked'],
  },
  {
    exchange: 'comment.events',
    queue: 'q.notification-service.comment-events',
    routingKeys: ['comment.created'],
  },
];

export class NotificationConsumer {
  private connection: AmqpConnection | null = null;
  private channel: AmqpChannel | null = null;
  private consumerTags: string[] = [];
  private stopping = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private inFlight = 0;

  isReady(): boolean {
    return this.channel !== null;
  }

  async start(): Promise<void> {
    this.stopping = false;
    const conn = await amqp.connect(config.RABBITMQ_URL, { timeout: 10_000 });
    const ch = await conn.createConfirmChannel();

    conn.on('error', (error: Error) => {
      logger.warn('RabbitMQ connection error', { reason: error.message });
    });
    conn.on('close', () => {
      this.channel = null;
      this.connection = null;
      if (!this.stopping) {
        logger.warn('RabbitMQ connection closed unexpectedly; scheduling reconnect');
        this.scheduleReconnect();
      }
    });

    ch.on('error', (error: Error) => {
      logger.warn('RabbitMQ channel error', { reason: error.message });
    });
    ch.on('close', () => {
      if (this.channel === ch) {
        this.channel = null;
      }
      if (!this.stopping) {
        logger.warn('RabbitMQ channel closed unexpectedly');
      }
    });

    this.reconnectAttempt = 0;

    await ch.assertExchange(config.RABBITMQ_NOTIFICATION_EXCHANGE, 'topic', { durable: true });
    await ch.prefetch(config.CONSUMER_PREFETCH);

    this.connection = conn;
    this.channel = ch;
    this.consumerTags = [];
    notificationService.setEventPublisher((event) => this.publishNotificationEvent(event));

    for (const sub of SUBSCRIPTIONS) {
      await ch.assertExchange(sub.exchange, 'topic', { durable: true });
      await ch.assertQueue(getDlqName(sub.queue), { durable: true });
      await ch.assertQueue(sub.queue, { durable: true });
      for (const routingKey of sub.routingKeys) {
        await ch.bindQueue(sub.queue, sub.exchange, routingKey);
      }
      for (let attempt = 1; attempt <= config.CONSUMER_MAX_RETRIES; attempt += 1) {
        await ch.assertQueue(getRetryQueueName(sub.queue, attempt), {
          durable: true,
          arguments: {
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': sub.queue,
          },
        });
      }

      const consumed = await ch.consume(
        sub.queue,
        (msg) => {
          if (!msg) return;
          this.inFlight += 1;
          void this.onMessage(ch, sub.queue, msg).finally(() => {
            this.inFlight -= 1;
          });
        },
        { noAck: false },
      );
      this.consumerTags.push(consumed.consumerTag);
    }

    logger.info('Notification consumers active', {
      queues: SUBSCRIPTIONS.map((s) => s.queue),
    });
  }

  private async onMessage(
    ch: AmqpChannel,
    mainQueue: string,
    msg: amqp.ConsumeMessage,
  ): Promise<void> {
    const retryCount = getRetryCount(msg.properties.headers as Record<string, unknown> | undefined);

    const decision = await notificationService.processEventMessage(
      msg.content,
      retryCount,
      config.CONSUMER_MAX_RETRIES,
    );

    try {
      if (decision.action === 'ack') {
        ch.ack(msg);
        return;
      }
      if (decision.action === 'retry') {
        const nextRetry = retryCount + 1;
        const delayMs = computeRetryDelayMs(nextRetry, {
          baseMs: config.CONSUMER_RETRY_BASE_MS,
          maxMs: config.CONSUMER_RETRY_MAX_MS,
        });
        await this.sendConfirmed(ch, getRetryQueueName(mainQueue, nextRetry), msg.content, {
          persistent: true,
          contentType: 'application/json',
          messageId: msg.properties.messageId,
          correlationId: msg.properties.correlationId,
          expiration: String(delayMs),
          headers: {
            ...(msg.properties.headers ?? {}),
            'x-retry-count': nextRetry,
            'x-last-error-code': decision.reasonCode,
          },
        });
        ch.ack(msg);
        return;
      }

      await this.sendConfirmed(ch, getDlqName(mainQueue), msg.content, {
        persistent: true,
        contentType: 'application/json',
        messageId: msg.properties.messageId,
        correlationId: msg.properties.correlationId,
        headers: {
          ...(msg.properties.headers ?? {}),
          'x-dlq-reason-code': decision.reasonCode,
          'x-dlq-at': new Date().toISOString(),
        },
      });
      ch.ack(msg);
    } catch (error) {
      logger.error('Failed to route notification message; nacking for redelivery', {
        queue: mainQueue,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      try {
        ch.nack(msg, false, true);
      } catch {
        // Channel closed.
      }
    }
  }

  async publishNotificationEvent(event: NotificationLifecycleEvent): Promise<void> {
    const ch = this.channel;
    if (!ch) {
      throw new Error('RabbitMQ channel is not ready');
    }
    const body = Buffer.from(JSON.stringify(event), 'utf8');
    await new Promise<void>((resolve, reject) => {
      ch.publish(
        config.RABBITMQ_NOTIFICATION_EXCHANGE,
        event.eventType,
        body,
        {
          persistent: true,
          contentType: 'application/json',
          messageId: event.eventId,
          correlationId: event.correlationId,
        },
        (err) => (err ? reject(err) : resolve()),
      );
    });
  }

  private sendConfirmed(
    ch: AmqpChannel,
    queue: string,
    body: Buffer,
    options: amqp.Options.Publish,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      ch.sendToQueue(queue, body, options, (err) => (err ? reject(err) : resolve()));
    });
  }

  scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) {
      return;
    }
    this.reconnectAttempt += 1;
    const delayMs = computeRetryDelayMs(this.reconnectAttempt, {
      baseMs: config.CONSUMER_RETRY_BASE_MS,
      maxMs: 30_000,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopping) return;
      void this.start().catch((error) => {
        logger.warn('RabbitMQ reconnect attempt failed', {
          attempt: this.reconnectAttempt,
          reason: error instanceof Error ? error.message : 'unknown',
        });
        this.scheduleReconnect();
      });
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  async stop(timeoutMs = 15_000): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ch = this.channel;
    const conn = this.connection;
    if (ch) {
      for (const tag of this.consumerTags) {
        try {
          await ch.cancel(tag);
        } catch {
          // Ignore already closed.
        }
      }
    }
    const deadline = Date.now() + timeoutMs;
    while (this.inFlight > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (ch) {
      try {
        await ch.close();
      } catch {
        // Ignore already closed.
      }
    }
    if (conn) {
      try {
        await conn.close();
      } catch {
        // Ignore already closed.
      }
    }
    notificationService.setEventPublisher(null);
    this.channel = null;
    this.connection = null;
    this.consumerTags = [];
  }
}

export const notificationConsumer = new NotificationConsumer();

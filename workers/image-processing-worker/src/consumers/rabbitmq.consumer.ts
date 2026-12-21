import * as amqp from 'amqplib';
import { config } from '../config';
import { mediaCallbackClient } from '../clients/media-callback.client';
import { handleMediaProcessingMessage } from '../handlers/process-media.handler';
import { workerStorage } from '../storage/minio.storage';
import { logger } from '../utils/logger';
import {
  computeRetryDelayMs,
  getDlqName,
  getRetryCount,
  getRetryQueueName,
} from '../utils/retry';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

export class MediaProcessingConsumer {
  private connection: AmqpConnection | null = null;
  private channel: AmqpChannel | null = null;
  private consumerTag: string | null = null;
  private stopping = false;
  private inFlight = 0;

  async start(): Promise<void> {
    this.stopping = false;
    const conn = await amqp.connect(config.RABBITMQ_URL, { timeout: 10_000 });
    const ch = await conn.createConfirmChannel();

    conn.on('error', (error: Error) => {
      logger.warn('RabbitMQ connection error', { reason: error.message });
    });
    conn.on('close', () => {
      if (!this.stopping) {
        logger.warn('RabbitMQ connection closed unexpectedly');
      }
    });

    await ch.assertExchange(config.RABBITMQ_MEDIA_EXCHANGE, 'topic', { durable: true });

    const dlqName = getDlqName(config.RABBITMQ_QUEUE);
    await ch.assertQueue(dlqName, { durable: true });

    await ch.assertQueue(config.RABBITMQ_QUEUE, { durable: true });
    await ch.bindQueue(
      config.RABBITMQ_QUEUE,
      config.RABBITMQ_MEDIA_EXCHANGE,
      'media.processing_requested',
    );

    // Pre-declare durable retry queues (TTL + dead-letter back to main queue).
    for (let attempt = 1; attempt <= config.WORKER_MAX_RETRIES; attempt += 1) {
      const retryQueue = getRetryQueueName(config.RABBITMQ_QUEUE, attempt);
      await ch.assertQueue(retryQueue, {
        durable: true,
        arguments: {
          'x-dead-letter-exchange': '',
          'x-dead-letter-routing-key': config.RABBITMQ_QUEUE,
        },
      });
    }

    await ch.prefetch(config.WORKER_PREFETCH);

    this.connection = conn;
    this.channel = ch;

    const consumed = await ch.consume(
      config.RABBITMQ_QUEUE,
      (msg) => {
        if (!msg) {
          return;
        }
        this.inFlight += 1;
        void this.onMessage(ch, msg).finally(() => {
          this.inFlight -= 1;
        });
      },
      { noAck: false },
    );

    this.consumerTag = consumed.consumerTag;
    logger.info('Image Processing Worker consuming queue', {
      exchange: config.RABBITMQ_MEDIA_EXCHANGE,
      queue: config.RABBITMQ_QUEUE,
      dlq: dlqName,
      prefetch: config.WORKER_PREFETCH,
      maxRetries: config.WORKER_MAX_RETRIES,
    });
  }

  private async onMessage(ch: AmqpChannel, msg: amqp.ConsumeMessage): Promise<void> {
    const retryCount = getRetryCount(msg.properties.headers as Record<string, unknown> | undefined);

    const decision = await handleMediaProcessingMessage(msg.content, retryCount, {
      storage: workerStorage,
      callbackClient: mediaCallbackClient,
      maxRetries: config.WORKER_MAX_RETRIES,
      imageOptions: {
        maxBytes: config.MAX_IMAGE_BYTES,
        maxPixels: config.MAX_IMAGE_PIXELS,
        thumbnailMaxEdge: config.THUMBNAIL_MAX_EDGE,
        thumbnailQuality: config.THUMBNAIL_QUALITY,
        displayMaxEdge: config.DISPLAY_MAX_EDGE,
        displayQuality: config.DISPLAY_QUALITY,
      },
      log: logger,
    });

    try {
      if (decision.action === 'ack') {
        ch.ack(msg);
        return;
      }

      if (decision.action === 'retry') {
        const nextRetry = retryCount + 1;
        const retryQueue = getRetryQueueName(config.RABBITMQ_QUEUE, nextRetry);
        const delayMs = computeRetryDelayMs(nextRetry, {
          baseMs: config.WORKER_RETRY_BASE_MS,
          maxMs: config.WORKER_RETRY_MAX_MS,
        });

        await this.publishConfirmed(ch, retryQueue, msg.content, {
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

      const dlqName = getDlqName(config.RABBITMQ_QUEUE);
      await this.publishConfirmed(ch, dlqName, msg.content, {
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
      logger.error('Failed to acknowledge or re-route message; leaving unacked for broker redelivery', {
        reason: error instanceof Error ? error.message : 'unknown',
      });
      try {
        ch.nack(msg, false, true);
      } catch {
        // Channel already closed; broker will redeliver unacked message automatically.
      }
    }
  }

  private publishConfirmed(
    ch: AmqpChannel,
    queue: string,
    body: Buffer,
    options: amqp.Options.Publish,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      ch.sendToQueue(queue, body, options, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  }

  async stop(timeoutMs = 15_000): Promise<void> {
    this.stopping = true;
    const ch = this.channel;
    const conn = this.connection;

    if (ch && this.consumerTag) {
      try {
        await ch.cancel(this.consumerTag);
      } catch {
        // Already cancelled/closed.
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
        // Already closed.
      }
    }
    if (conn) {
      try {
        await conn.close();
      } catch {
        // Already closed.
      }
    }
    this.channel = null;
    this.connection = null;
    this.consumerTag = null;
  }
}

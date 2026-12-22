import * as amqp from 'amqplib';
import { config } from '../config';
import { logger } from '../lib/logger';
import {
  authEventsService,
  type AuthEventDecision,
  type AuthEventsService,
} from '../services/auth-events.service';
import {
  computeRetryDelayMs,
  getDlqName,
  getRetryCount,
  getRetryQueueName,
} from '../utils/retry';

export const AUTH_EVENTS_EXCHANGE = 'auth.events';
export const AUTH_EVENTS_QUEUE = 'q.user-service.auth-events';
export const AUTH_EVENTS_BINDING_KEY = 'auth.user.#';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpConfirmChannel = Awaited<ReturnType<AmqpConnection['createConfirmChannel']>>;

export type AmqpConnectFn = (
  url: string,
  socketOptions: { timeout: number },
) => Promise<AmqpConnection>;

export interface AuthEventsConsumerOptions {
  url?: string;
  exchange?: string;
  queue?: string;
  bindingKey?: string;
  prefetch?: number;
  maxRetries?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  service?: Pick<AuthEventsService, 'ingestEvent'>;
  connect?: AmqpConnectFn;
  log?: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;
  startupMaxAttempts?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  connectTimeoutMs?: number;
  confirmTimeoutMs?: number;
  stopTimeoutMs?: number;
}

interface ActiveConnection {
  connection: AmqpConnection;
  channel: AmqpConfirmChannel;
  consumerTag: string;
}

async function safeCloseChannel(channel: AmqpConfirmChannel): Promise<void> {
  try {
    await channel.close();
  } catch {
    // Already closed or closing.
  }
}

async function safeCloseConnection(connection: AmqpConnection): Promise<void> {
  try {
    await connection.close();
  } catch {
    // Already closed or closing.
  }
}

/**
 * RabbitMQ consumer for Auth Service domain events.
 *
 * Reliability contract:
 * - manual acknowledgements with bounded prefetch;
 * - durable topic exchange, main queue, bounded `.retry.<n>` queues and `.dlq`;
 * - publisher confirms are awaited before the original message is acknowledged;
 * - malformed/permanent failures go directly to the DLQ;
 * - readiness is true only after every topology declaration and consumer
 *   registration succeeds, and is cleared immediately on channel/connection
 *   failure or during reconnection;
 * - reconnects are single-flight with bounded exponential backoff;
 * - retry metadata is carried in persistent messages and broker redelivery is
 *   used instead of tight `nack(requeue=true)` loops.
 */
export class AuthEventsConsumer {
  private readonly url: string;
  private readonly exchange: string;
  private readonly queue: string;
  private readonly bindingKey: string;
  private readonly prefetch: number;
  private readonly maxRetries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly service: Pick<AuthEventsService, 'ingestEvent'>;
  private readonly connect: AmqpConnectFn;
  private readonly log: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;
  private readonly startupMaxAttempts: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly connectTimeoutMs: number;
  private readonly confirmTimeoutMs: number;
  private readonly stopTimeoutMs: number;

  private active: ActiveConnection | null = null;
  private ready = false;
  private started = false;
  private stopping = false;
  private connecting: Promise<boolean> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempt = 0;
  private inFlight = 0;
  private sleepTimer: NodeJS.Timeout | null = null;
  private sleepResolver: (() => void) | null = null;

  constructor(options: AuthEventsConsumerOptions = {}) {
    this.url = options.url ?? config.RABBITMQ_URL;
    this.exchange = options.exchange ?? AUTH_EVENTS_EXCHANGE;
    this.queue = options.queue ?? AUTH_EVENTS_QUEUE;
    this.bindingKey = options.bindingKey ?? AUTH_EVENTS_BINDING_KEY;
    this.prefetch = options.prefetch ?? config.CONSUMER_PREFETCH;
    this.maxRetries = options.maxRetries ?? config.CONSUMER_MAX_RETRIES;
    this.retryBaseMs = options.retryBaseMs ?? config.CONSUMER_RETRY_BASE_MS;
    this.retryMaxMs = options.retryMaxMs ?? config.CONSUMER_RETRY_MAX_MS;
    this.service = options.service ?? authEventsService;
    this.connect =
      options.connect ?? ((url, socketOptions) => amqp.connect(url, socketOptions));
    this.log = options.log ?? logger;
    this.startupMaxAttempts = options.startupMaxAttempts ?? 5;
    this.reconnectBaseMs = options.reconnectBaseMs ?? 1_000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30_000;
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
    this.confirmTimeoutMs = options.confirmTimeoutMs ?? 10_000;
    this.stopTimeoutMs = options.stopTimeoutMs ?? 10_000;
  }

  isReady(): boolean {
    return this.ready && this.active !== null && !this.stopping;
  }

  async start(): Promise<void> {
    if (this.started && !this.stopping) {
      return;
    }
    if (this.connecting) {
      await this.connecting;
      return;
    }

    this.stopping = false;
    this.started = true;
    this.reconnectAttempt = 0;

    const pending = this.runStartupAttempts();
    this.connecting = pending;
    let connected = false;
    try {
      connected = await pending;
    } finally {
      if (this.connecting === pending) {
        this.connecting = null;
      }
    }

    if (!connected && !this.stopping && this.active === null) {
      this.scheduleReconnect();
    }
  }

  async stop(timeoutMs = this.stopTimeoutMs): Promise<void> {
    this.stopping = true;
    this.started = false;
    this.ready = false;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.cancelSleep();

    const active = this.active;
    this.active = null;

    const boundedTimeout = Math.max(0, timeoutMs);
    const deadline = Date.now() + boundedTimeout;

    if (active) {
      // Cancellation itself can hang on a half-open broker connection, so it
      // shares the same bounded shutdown budget as the in-flight drain.
      const remaining = Math.max(0, deadline - Date.now());
      await this.waitBounded(
        (async () => active.channel.cancel(active.consumerTag))(),
        remaining,
      );
    }

    while (this.inFlight > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    const connecting = this.connecting;
    if (connecting) {
      const remaining = Math.max(0, deadline - Date.now());
      await this.waitBounded(connecting, remaining);
    }

    if (active) {
      const remaining = Math.max(0, deadline - Date.now());
      // Attempt both closes concurrently so a stuck channel close cannot
      // prevent the underlying connection from being closed too.
      await Promise.all([
        this.waitBounded(safeCloseChannel(active.channel), remaining),
        this.waitBounded(safeCloseConnection(active.connection), remaining),
      ]);
    }
  }

  private async runStartupAttempts(): Promise<boolean> {
    for (let attempt = 1; attempt <= this.startupMaxAttempts; attempt += 1) {
      if (this.stopping) {
        return false;
      }
      if (await this.tryEstablishOnce('startup', attempt, this.startupMaxAttempts)) {
        return true;
      }
      if (attempt < this.startupMaxAttempts && !this.stopping) {
        const delayMs = computeRetryDelayMs(attempt, {
          baseMs: this.reconnectBaseMs,
          maxMs: this.reconnectMaxMs,
        });
        await this.sleep(delayMs);
      }
    }
    return false;
  }

  private scheduleReconnect(): void {
    if (
      this.stopping ||
      this.reconnectTimer !== null ||
      this.connecting !== null ||
      this.active !== null
    ) {
      return;
    }

    this.reconnectAttempt += 1;
    const delayMs = computeRetryDelayMs(this.reconnectAttempt, {
      baseMs: this.reconnectBaseMs,
      maxMs: this.reconnectMaxMs,
    });
    this.log.info('Scheduling RabbitMQ consumer reconnect', {
      attempt: this.reconnectAttempt,
      delayMs,
    });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.reconnectNow();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private async reconnectNow(): Promise<void> {
    if (this.stopping || this.active !== null || this.connecting !== null) {
      return;
    }

    const pending = this.tryEstablishOnce('reconnect', this.reconnectAttempt);
    this.connecting = pending;
    let connected = false;
    try {
      connected = await pending;
    } finally {
      if (this.connecting === pending) {
        this.connecting = null;
      }
    }

    if (!connected && !this.stopping && this.active === null) {
      this.scheduleReconnect();
    }
  }

  private async tryEstablishOnce(
    stage: 'startup' | 'reconnect',
    attempt: number,
    maxAttempts?: number,
  ): Promise<boolean> {
    if (this.stopping) {
      return false;
    }
    try {
      await this.establishConnection();
      return true;
    } catch (error) {
      if (!this.stopping) {
        this.log.warn('RabbitMQ consumer connection attempt failed', {
          stage,
          attempt,
          ...(maxAttempts !== undefined ? { maxAttempts } : {}),
          reason: error instanceof Error ? error.message : 'unknown',
        });
      }
      return false;
    }
  }

  private async establishConnection(): Promise<void> {
    if (this.stopping) {
      throw new Error('Consumer is stopping');
    }
    if (this.active !== null) {
      throw new Error('Consumer is already connected');
    }

    const connection = await this.connect(this.url, { timeout: this.connectTimeoutMs });
    let pendingClosed = false;
    let pendingError: Error | null = null;
    let channel: AmqpConfirmChannel | null = null;
    let pendingAborted = false;

    const assertPendingHealthy = (stage: string): void => {
      if (pendingError) {
        throw pendingError;
      }
      if (this.stopping || pendingClosed) {
        throw new Error(`RabbitMQ connection closed during ${stage}`);
      }
    };

    connection.on('error', (error: Error) => {
      if (!this.stopping) {
        this.log.warn('RabbitMQ connection error', { reason: error.message });
      }
      if (this.active?.connection === connection) {
        this.dropActive(this.active, 'connection error');
        return;
      }
      pendingError = error;
    });
    connection.on('close', () => {
      if (this.active?.connection === connection) {
        this.dropActive(this.active, 'connection closed');
        return;
      }
      pendingClosed = true;
    });

    try {
      assertPendingHealthy('startup');

      channel = await connection.createConfirmChannel();
      const confirmChannel = channel;

      confirmChannel.on('error', (error: Error) => {
        if (!this.stopping) {
          this.log.warn('RabbitMQ channel error', { reason: error.message });
        }
        if (this.active?.channel === confirmChannel) {
          this.dropActive(this.active, 'channel error');
          return;
        }
        pendingError = error;
      });
      confirmChannel.on('close', () => {
        if (this.active?.channel === confirmChannel) {
          this.dropActive(this.active, 'channel closed');
          return;
        }
        pendingClosed = true;
      });

      await confirmChannel.prefetch(this.prefetch);
      assertPendingHealthy('topology setup');

      await confirmChannel.assertExchange(this.exchange, 'topic', { durable: true });
      await confirmChannel.assertQueue(getDlqName(this.queue), { durable: true });
      await confirmChannel.assertQueue(this.queue, { durable: true });
      await confirmChannel.bindQueue(this.queue, this.exchange, this.bindingKey);

      for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
        await confirmChannel.assertQueue(getRetryQueueName(this.queue, attempt), {
          durable: true,
          arguments: {
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': this.queue,
          },
        });
      }

      assertPendingHealthy('topology setup');

      const consumed = await confirmChannel.consume(
        this.queue,
        (msg) => {
          if (!msg) {
            return;
          }
          if (this.stopping || pendingAborted || pendingError || pendingClosed) {
            // Leave unacknowledged so the broker redelivers after shutdown.
            return;
          }
          this.inFlight += 1;
          void this.handleMessage(confirmChannel, msg)
            .catch((error: unknown) => {
              this.log.error('Unhandled error while processing Auth event message', {
                queue: this.queue,
                reason: error instanceof Error ? error.message : 'unknown',
              });
            })
            .finally(() => {
              this.inFlight -= 1;
            });
        },
        { noAck: false },
      );

      if (pendingError || this.stopping || pendingClosed) {
        pendingAborted = true;
        try {
          await confirmChannel.cancel(consumed.consumerTag);
        } catch {
          // Ignore cleanup errors during abort.
        }
        if (pendingError) {
          throw pendingError;
        }
        throw new Error('RabbitMQ connection closed while registering consumer');
      }

      this.active = {
        connection,
        channel: confirmChannel,
        consumerTag: consumed.consumerTag,
      };
      this.ready = true;
      this.reconnectAttempt = 0;
      this.log.info('Auth events consumer ready', {
        exchange: this.exchange,
        queue: this.queue,
        bindingKey: this.bindingKey,
        prefetch: this.prefetch,
        maxRetries: this.maxRetries,
      });
    } catch (error) {
      pendingAborted = true;
      if (channel) {
        await safeCloseChannel(channel);
      }
      await safeCloseConnection(connection);
      throw error;
    }
  }

  private dropActive(active: ActiveConnection, reason: string): void {
    if (this.active !== active) {
      return;
    }
    this.active = null;
    this.ready = false;

    if (!this.stopping) {
      this.log.warn('RabbitMQ consumer lost connection; marking unready', { reason });
    }

    void Promise.all([
      safeCloseChannel(active.channel),
      safeCloseConnection(active.connection),
    ]);

    if (!this.stopping) {
      this.scheduleReconnect();
    }
  }

  private invalidateChannel(channel: AmqpConfirmChannel, reason: string): void {
    const active = this.active;
    if (active && active.channel === channel) {
      this.dropActive(active, reason);
    }
  }

  private async handleMessage(
    channel: AmqpConfirmChannel,
    msg: amqp.ConsumeMessage,
  ): Promise<void> {
    const headers = msg.properties.headers as Record<string, unknown> | undefined;
    const retryCount = getRetryCount(headers);

    let decision: AuthEventDecision;
    try {
      decision = await this.service.ingestEvent(msg.content, retryCount, this.maxRetries);
    } catch (error) {
      this.log.error('Unexpected Auth event handler failure', {
        queue: this.queue,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      decision =
        retryCount >= this.maxRetries
          ? { action: 'dlq', reasonCode: 'UNEXPECTED_PROCESSING_ERROR' }
          : { action: 'retry', reasonCode: 'UNEXPECTED_PROCESSING_ERROR' };
    }

    try {
      if (decision.action === 'ack') {
        channel.ack(msg);
        return;
      }

      if (decision.action === 'retry') {
        const nextRetry = retryCount + 1;
        if (nextRetry > this.maxRetries) {
          await this.publishToDlq(channel, msg, decision.reasonCode);
          channel.ack(msg);
          return;
        }

        const delayMs = computeRetryDelayMs(nextRetry, {
          baseMs: this.retryBaseMs,
          maxMs: this.retryMaxMs,
        });
        await this.sendConfirmed(
          channel,
          getRetryQueueName(this.queue, nextRetry),
          msg.content,
          {
            persistent: true,
            contentType: 'application/json',
            contentEncoding: 'utf-8',
            messageId: msg.properties.messageId,
            correlationId: msg.properties.correlationId,
            expiration: String(delayMs),
            headers: {
              ...(headers ?? {}),
              'x-retry-count': nextRetry,
              'x-last-error-code': decision.reasonCode,
            },
          },
        );
        channel.ack(msg);
        return;
      }

      await this.publishToDlq(channel, msg, decision.reasonCode);
      channel.ack(msg);
    } catch (error) {
      this.log.error('Failed to route Auth event message; forcing broker redelivery', {
        queue: this.queue,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      // Do not tight-loop with nack(requeue=true). Closing the channel/connection
      // leaves unacknowledged messages for broker redelivery after backoff.
      this.invalidateChannel(channel, 'message routing failed');
    }
  }

  private publishToDlq(
    channel: AmqpConfirmChannel,
    msg: amqp.ConsumeMessage,
    reasonCode: string,
  ): Promise<void> {
    const headers = msg.properties.headers as Record<string, unknown> | undefined;
    return this.sendConfirmed(channel, getDlqName(this.queue), msg.content, {
      persistent: true,
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      messageId: msg.properties.messageId,
      correlationId: msg.properties.correlationId,
      headers: {
        ...(headers ?? {}),
        'x-dlq-reason-code': reasonCode,
        'x-dlq-at': new Date().toISOString(),
      },
    });
  }

  private sendConfirmed(
    channel: AmqpConfirmChannel,
    queue: string,
    body: Buffer,
    options: amqp.Options.Publish,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(new Error(`RabbitMQ publish confirm timed out after ${this.confirmTimeoutMs}ms`));
      }, this.confirmTimeoutMs);
      timer.unref?.();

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

      try {
        channel.sendToQueue(queue, body, options, (error) => {
          finish(error);
        });
      } catch (error) {
        finish(error);
      }
    });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.sleepResolver = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.sleepResolver = null;
        resolve();
      }, Math.max(0, ms));
      this.sleepTimer.unref?.();
    });
  }

  private cancelSleep(): void {
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    const resolver = this.sleepResolver;
    this.sleepResolver = null;
    resolver?.();
  }

  private async waitBounded(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(0, timeoutMs));
      timer.unref?.();
      void promise.then(finish, finish);
    });
  }
}

export const authEventsConsumer = new AuthEventsConsumer();

import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { AuthOutboxEvent } from '@prisma/client';
import { config } from '../config';
import {
  closeEventPublisher,
  connectEventPublisher,
  publishSerializedEvent,
} from '../lib/rabbitmq';
import { logger } from '../lib/logger';
import { serializeOutboxEvent, type SerializedOutboxEvent } from './envelope';
import { isPermanentOutboxError } from './outbox-errors';
import {
  computeBackoffDelayMs,
  formatOutboxError,
  sanitizeErrorMessage,
} from './outbox-retry';
import { outboxRepository, type OutboxRepository } from './outbox-repository';

export interface OutboxDispatcherSettings {
  maxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  pollIntervalMs: number;
  batchSize: number;
  confirmTimeoutMs: number;
  claimLeaseMs: number;
  retentionDays: number;
}

export interface OutboxEventPublisher {
  ensureConnected(): Promise<void>;
  publish(
    event: SerializedOutboxEvent,
    options: { confirmTimeoutMs: number },
  ): Promise<void>;
}

export interface DispatcherLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export interface OutboxDispatcherDependencies {
  repository: OutboxRepository;
  publisher: OutboxEventPublisher;
  settings: OutboxDispatcherSettings;
  clock: () => Date;
  random: () => number;
  log: DispatcherLogger;
  workerId: string;
}

export interface OutboxCycleResult {
  claimed: number;
  published: number;
  retried: number;
  failed: number;
  released: number;
  cleaned: number;
}

export interface OutboxDispatcherOverrides {
  repository?: OutboxRepository;
  publisher?: OutboxEventPublisher;
  settings?: Partial<OutboxDispatcherSettings>;
  clock?: () => Date;
  random?: () => number;
  log?: DispatcherLogger;
  workerId?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WORKER_ID_MAX_LENGTH = 128;

export function defaultOutboxSettings(): OutboxDispatcherSettings {
  return {
    maxAttempts: config.OUTBOX_MAX_ATTEMPTS,
    retryBaseMs: config.OUTBOX_RETRY_BASE_MS,
    retryMaxMs: config.OUTBOX_RETRY_MAX_MS,
    pollIntervalMs: config.OUTBOX_POLL_INTERVAL_MS,
    batchSize: config.OUTBOX_BATCH_SIZE,
    confirmTimeoutMs: config.OUTBOX_CONFIRM_TIMEOUT_MS,
    claimLeaseMs: config.OUTBOX_CLAIM_LEASE_MS,
    retentionDays: config.OUTBOX_RETENTION_DAYS,
  };
}

const defaultPublisher: OutboxEventPublisher = {
  ensureConnected: connectEventPublisher,
  publish: (event, options) => publishSerializedEvent(event, options),
};

function defaultWorkerId(): string {
  return `auth-service:${hostname()}:${process.pid}:${randomUUID()}`.slice(
    0,
    WORKER_ID_MAX_LENGTH,
  );
}

/**
 * Background dispatcher for the auth transactional outbox.
 *
 * Lifecycle contract:
 * - started explicitly from `server.ts` after database initialization;
 * - a single poll loop per instance (no overlapping cycles);
 * - claims due PENDING rows and expired PROCESSING leases in sequence order;
 * - publishes sequentially, awaiting broker confirms before marking PUBLISHED;
 * - fences all updates with the row's `lock_token`;
 * - stops claiming on shutdown and releases unprocessed claimed rows back to
 *   PENDING, while allowing the in-flight publish (bounded by the confirm
 *   timeout) to finish cleanly.
 */
export class OutboxDispatcher {
  private readonly repository: OutboxRepository;
  private readonly publisher: OutboxEventPublisher;
  private readonly settings: OutboxDispatcherSettings;
  private readonly clock: () => Date;
  private readonly random: () => number;
  private readonly log: DispatcherLogger;
  private readonly workerId: string;

  private running = false;
  private stopping = false;
  private loopPromise: Promise<void> | null = null;
  private wakeSleep: (() => void) | null = null;
  private publisherUnavailableLogged = false;

  constructor(dependencies: OutboxDispatcherDependencies) {
    this.repository = dependencies.repository;
    this.publisher = dependencies.publisher;
    this.settings = dependencies.settings;
    this.clock = dependencies.clock;
    this.random = dependencies.random;
    this.log = dependencies.log;
    this.workerId = dependencies.workerId;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  /** Start the background poll loop. Calling start while running is a no-op. */
  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.stopping = false;
    this.loopPromise = this.loop();
  }

  /**
   * Stop claiming new rows, wake a sleeping poll, and wait up to `timeoutMs`
   * for the in-flight cycle to finish. Returns false if the cycle is still
   * running when the timeout expires (for example a hung broker confirm).
   */
  async stop(timeoutMs = this.settings.confirmTimeoutMs + 5_000): Promise<boolean> {
    this.stopping = true;
    this.wake();
    return this.waitForStopped(timeoutMs);
  }

  /** Wait for the loop to exit after stop(), bounded by `timeoutMs`. */
  async waitForStopped(timeoutMs: number): Promise<boolean> {
    const loop = this.loopPromise;
    if (!loop) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }, timeoutMs);
      timer.unref?.();

      void loop
        .then(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(true);
          }
        })
        .catch(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(true);
          }
        });
    });
  }

  /** Run a single claim/publish/cleanup cycle. Exposed for tests and diagnostics. */
  async runOnce(): Promise<OutboxCycleResult> {
    const result: OutboxCycleResult = {
      claimed: 0,
      published: 0,
      retried: 0,
      failed: 0,
      released: 0,
      cleaned: 0,
    };

    try {
      await this.publisher.ensureConnected();
      if (this.publisherUnavailableLogged) {
        this.log.info('RabbitMQ publisher reconnected; resuming outbox dispatch');
        this.publisherUnavailableLogged = false;
      }
    } catch (error) {
      if (!this.publisherUnavailableLogged) {
        this.log.warn('RabbitMQ unavailable; outbox events remain pending', {
          reason: sanitizeErrorMessage(error),
        });
        this.publisherUnavailableLogged = true;
      }
      return result;
    }

    if (this.stopping) {
      return result;
    }

    const claimed = await this.repository.claimBatch({
      workerId: this.workerId,
      batchSize: this.settings.batchSize,
      leaseMs: this.settings.claimLeaseMs,
      now: this.clock(),
    });
    result.claimed = claimed.length;

    for (const row of claimed) {
      if (this.stopping) {
        await this.releaseRow(row, result);
        continue;
      }
      await this.processRow(row, result);
    }

    if (!this.stopping) {
      try {
        const cutoff = new Date(
          this.clock().getTime() - this.settings.retentionDays * DAY_MS,
        );
        result.cleaned = await this.repository.deletePublishedBefore(
          cutoff,
          this.settings.batchSize,
        );
      } catch (error) {
        this.log.warn('Outbox cleanup failed', { reason: sanitizeErrorMessage(error) });
      }
    }

    return result;
  }

  private async loop(): Promise<void> {
    try {
      while (!this.stopping) {
        try {
          await this.runOnce();
        } catch (error) {
          this.log.error('Outbox dispatcher cycle failed', {
            reason: sanitizeErrorMessage(error),
          });
        }
        if (this.stopping) {
          break;
        }
        await this.sleep(this.settings.pollIntervalMs);
      }
    } finally {
      this.running = false;
      this.loopPromise = null;
      this.wakeSleep = null;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.stopping) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        this.wakeSleep = null;
        resolve();
      }, ms);
      timer.unref?.();
      this.wakeSleep = () => {
        clearTimeout(timer);
        this.wakeSleep = null;
        resolve();
      };
    });
  }

  private wake(): void {
    const wake = this.wakeSleep;
    if (wake) {
      wake();
    }
  }

  private async releaseRow(row: AuthOutboxEvent, result: OutboxCycleResult): Promise<void> {
    if (!row.lockToken) {
      this.log.warn('Claimed outbox row has no lock token; skipping release', {
        eventId: row.eventId,
      });
      return;
    }
    const updated = await this.repository.releaseClaim({
      eventId: row.eventId,
      lockToken: row.lockToken,
    });
    if (updated) {
      result.released += 1;
    } else {
      this.log.warn('Outbox claim lease lost before release', { eventId: row.eventId });
    }
  }

  private async processRow(row: AuthOutboxEvent, result: OutboxCycleResult): Promise<void> {
    if (!row.lockToken) {
      this.log.warn('Claimed outbox row has no lock token; leaving lease to expire', {
        eventId: row.eventId,
      });
      return;
    }
    const lockToken = row.lockToken;

    let serialized: SerializedOutboxEvent;
    try {
      serialized = serializeOutboxEvent({
        eventId: row.eventId,
        eventType: row.eventType,
        eventVersion: row.eventVersion,
        occurredAt: row.occurredAt,
        payload: row.payload,
      });
    } catch (error) {
      const reason = formatOutboxError(error);
      const updated = await this.repository.markFailed({
        eventId: row.eventId,
        lockToken,
        error: reason,
      });
      if (updated) {
        result.failed += 1;
      } else {
        this.log.warn('Outbox claim lease lost before permanent failure update', {
          eventId: row.eventId,
        });
      }
      this.log.error('Outbox event failed permanently during serialization', {
        eventId: row.eventId,
        eventType: row.eventType,
        reason,
      });
      return;
    }

    try {
      await this.publisher.publish(serialized, {
        confirmTimeoutMs: this.settings.confirmTimeoutMs,
      });
    } catch (error) {
      if (this.stopping) {
        // The confirm was interrupted by shutdown (for example because
        // RabbitMQ was closed to unblock a timeout). Release the row without
        // consuming an attempt so it is immediately claimable on restart.
        await this.releaseRow(row, result);
        return;
      }
      await this.handlePublishFailure(row, lockToken, error, result);
      return;
    }

    const updated = await this.repository.markPublished({
      eventId: row.eventId,
      lockToken,
      now: this.clock(),
    });
    if (updated) {
      result.published += 1;
    } else {
      // The publish was confirmed, so this can only mean the lease expired and
      // another worker owns the row now. At-least-once allows the duplicate.
      this.log.warn('Outbox event published but claim lease was lost before update', {
        eventId: row.eventId,
        eventType: row.eventType,
      });
    }
  }

  private async handlePublishFailure(
    row: AuthOutboxEvent,
    lockToken: string,
    error: unknown,
    result: OutboxCycleResult,
  ): Promise<void> {
    const attemptNumber = row.attemptCount + 1;
    const reason = formatOutboxError(error);

    if (isPermanentOutboxError(error) || attemptNumber >= this.settings.maxAttempts) {
      const updated = await this.repository.markFailed({
        eventId: row.eventId,
        lockToken,
        error: reason,
      });
      if (updated) {
        result.failed += 1;
      } else {
        this.log.warn('Outbox claim lease lost before failure update', {
          eventId: row.eventId,
        });
      }
      this.log.error(
        isPermanentOutboxError(error)
          ? 'Outbox event failed permanently and was marked FAILED'
          : 'Outbox event exhausted retry attempts and was marked FAILED',
        {
          eventId: row.eventId,
          eventType: row.eventType,
          attemptCount: attemptNumber,
          reason,
        },
      );
      return;
    }

    const delayMs = computeBackoffDelayMs(attemptNumber, {
      baseMs: this.settings.retryBaseMs,
      maxMs: this.settings.retryMaxMs,
      random: this.random,
    });
    const nextAttemptAt = new Date(this.clock().getTime() + delayMs);
    const updated = await this.repository.markRetry({
      eventId: row.eventId,
      lockToken,
      nextAttemptAt,
      error: reason,
    });
    if (updated) {
      result.retried += 1;
    } else {
      this.log.warn('Outbox claim lease lost before retry update', {
        eventId: row.eventId,
      });
    }
    this.log.warn('Outbox event publish failed; scheduled retry', {
      eventId: row.eventId,
      eventType: row.eventType,
      attemptCount: attemptNumber,
      retryDelayMs: delayMs,
      reason,
    });
  }
}

export function createOutboxDispatcher(
  overrides: OutboxDispatcherOverrides = {},
): OutboxDispatcher {
  const settings: OutboxDispatcherSettings = {
    ...defaultOutboxSettings(),
    ...overrides.settings,
  };
  return new OutboxDispatcher({
    repository: overrides.repository ?? outboxRepository,
    publisher: overrides.publisher ?? defaultPublisher,
    settings,
    clock: overrides.clock ?? (() => new Date()),
    random: overrides.random ?? Math.random,
    log: overrides.log ?? logger,
    workerId: overrides.workerId ?? defaultWorkerId(),
  });
}

/** Process-wide dispatcher started from server.ts after DB initialization. */
export const outboxDispatcher = createOutboxDispatcher();

export { closeEventPublisher };

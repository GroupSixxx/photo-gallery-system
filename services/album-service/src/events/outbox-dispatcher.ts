import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { AlbumOutboxEvent } from '@prisma/client';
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
  cleanupIntervalMs: number;
  cleanupMaxBatches: number;
  cleanupBudgetMs: number;
}

export interface OutboxEventPublisher {
  ensureConnected(): Promise<void>;
  publish(
    event: SerializedOutboxEvent,
    options: { confirmTimeoutMs: number },
  ): Promise<void>;
}

export interface OutboxCycleResult {
  claimed: number;
  published: number;
  retried: number;
  failed: number;
  released: number;
  cleaned: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;
const DEFAULT_CLEANUP_MAX_BATCHES = 50;
// Maximum wall-clock time spent on a single retention cleanup cycle. When
// exceeded the cycle stops early and the timer is left untouched so the next
// poll interval resumes from where it left off.
const DEFAULT_CLEANUP_BUDGET_MS = 30_000;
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
    cleanupIntervalMs: CLEANUP_INTERVAL_MS,
    cleanupMaxBatches: DEFAULT_CLEANUP_MAX_BATCHES,
    cleanupBudgetMs: DEFAULT_CLEANUP_BUDGET_MS,
  };
}

const defaultPublisher: OutboxEventPublisher = {
  ensureConnected: connectEventPublisher,
  publish: (event, options) => publishSerializedEvent(event, options),
};

function defaultWorkerId(): string {
  return `album-service:${hostname()}:${process.pid}:${randomUUID()}`.slice(
    0,
    WORKER_ID_MAX_LENGTH,
  );
}

export class OutboxDispatcher {
  private readonly repository: OutboxRepository;
  private readonly publisher: OutboxEventPublisher;
  private readonly settings: OutboxDispatcherSettings;
  private readonly clock: () => Date;
  private readonly random: () => number;
  private readonly workerId: string;

  private running = false;
  private stopping = false;
  private loopPromise: Promise<void> | null = null;
  private wakeSleep: (() => void) | null = null;
  private lastCleanupMs = 0;

  constructor(options?: {
    repository?: OutboxRepository;
    publisher?: OutboxEventPublisher;
    settings?: Partial<OutboxDispatcherSettings>;
    clock?: () => Date;
    random?: () => number;
    workerId?: string;
  }) {
    this.repository = options?.repository ?? outboxRepository;
    this.publisher = options?.publisher ?? defaultPublisher;
    this.settings = { ...defaultOutboxSettings(), ...options?.settings };
    this.clock = options?.clock ?? (() => new Date());
    this.random = options?.random ?? Math.random;
    this.workerId = options?.workerId ?? defaultWorkerId();
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.stopping = false;
    this.loopPromise = this.loop();
  }

  async stop(timeoutMs = this.settings.confirmTimeoutMs + 5_000): Promise<boolean> {
    this.stopping = true;
    this.wake();
    const loop = this.loopPromise;
    if (!loop) {
      return true;
    }

    const stopped = await new Promise<boolean>((resolve) => {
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

    await closeEventPublisher();
    return stopped;
  }

  async runOnce(): Promise<OutboxCycleResult> {
    const result: OutboxCycleResult = {
      claimed: 0,
      published: 0,
      retried: 0,
      failed: 0,
      released: 0,
      cleaned: 0,
    };

    const now = this.clock();
    const rows = await this.repository.claimBatch({
      workerId: this.workerId,
      batchSize: this.settings.batchSize,
      leaseMs: this.settings.claimLeaseMs,
      now,
    });
    result.claimed = rows.length;

    // Ensure the publisher connection is maintained even when the outbox is
    // empty, so readiness reflects broker availability and recovers after an
    // outage without waiting for the next domain event.
    let brokerReady = true;
    try {
      await this.publisher.ensureConnected();
    } catch (error) {
      brokerReady = false;
      if (rows.length > 0) {
        logger.warn('Outbox broker unavailable; deferring batch', {
          reason: sanitizeErrorMessage(error),
        });
      }
    }

    if (rows.length > 0) {
      for (const row of rows) {
        if (this.stopping || !brokerReady) {
          const lockToken = row.lockToken;
          if (lockToken) {
            await this.repository.releaseClaim({ eventId: row.eventId, lockToken });
            result.released += 1;
          }
          continue;
        }
        await this.processRow(row, result);
      }
    }

    const currentMs = this.clock().getTime();
    if (currentMs - this.lastCleanupMs >= this.settings.cleanupIntervalMs) {
      const cutoff = new Date(currentMs - this.settings.retentionDays * DAY_MS);
      const budgetDeadlineMs = currentMs + this.settings.cleanupBudgetMs;
      let interrupted = false;
      try {
        for (
          let batch = 0;
          batch < this.settings.cleanupMaxBatches;
          batch += 1
        ) {
          // Stop early if the dispatcher is shutting down or the wall-clock
          // budget for this cycle has been exhausted. Leave lastCleanupMs
          // unchanged so the next poll retries promptly.
          if (this.stopping || this.clock().getTime() >= budgetDeadlineMs) {
            interrupted = true;
            break;
          }

          const deleted = await this.repository.deletePublishedBefore(
            cutoff,
            this.settings.batchSize,
          );
          result.cleaned += deleted;
          if (deleted < this.settings.batchSize) {
            break;
          }
        }
        // Advance the interval cadence after either draining all eligible rows
        // or reaching the per-interval cleanupMaxBatches cap cleanly. Only an
        // interruption (time-budget exhaustion, shutdown) or an exception leaves
        // lastCleanupMs untouched so the incomplete pass resumes promptly.
        if (!interrupted) {
          this.lastCleanupMs = currentMs;
        }
      } catch (error) {
        logger.warn('Outbox retention cleanup failed; will retry', {
          reason: sanitizeErrorMessage(error),
        });
      }
    }

    return result;
  }

  private async processRow(row: AlbumOutboxEvent, result: OutboxCycleResult): Promise<void> {
    const lockToken = row.lockToken;
    if (!lockToken) {
      return;
    }

    try {
      const serialized = serializeOutboxEvent({
        eventId: row.eventId,
        eventType: row.eventType,
        eventVersion: row.eventVersion,
        correlationId: row.correlationId,
        occurredAt: row.occurredAt,
        payload: row.payload,
      });

      await this.publisher.publish(serialized, {
        confirmTimeoutMs: this.settings.confirmTimeoutMs,
      });

      await this.repository.markPublished({
        eventId: row.eventId,
        lockToken,
        now: this.clock(),
      });
      result.published += 1;
    } catch (error) {
      const formatted = formatOutboxError(error);
      const nextAttempt = row.attemptCount + 1;

      if (isPermanentOutboxError(error) || nextAttempt >= this.settings.maxAttempts) {
        await this.repository.markFailed({
          eventId: row.eventId,
          lockToken,
          error: formatted,
        });
        result.failed += 1;
        logger.error('Outbox event quarantined as FAILED', {
          eventId: row.eventId,
          eventType: row.eventType,
          attempt: nextAttempt,
          reason: formatted,
        });
        return;
      }

      const delayMs = computeBackoffDelayMs(nextAttempt, {
        baseMs: this.settings.retryBaseMs,
        maxMs: this.settings.retryMaxMs,
        random: this.random,
      });
      await this.repository.markRetry({
        eventId: row.eventId,
        lockToken,
        error: formatted,
        nextAttemptAt: new Date(this.clock().getTime() + delayMs),
      });
      result.retried += 1;
      logger.warn('Outbox event scheduled for retry', {
        eventId: row.eventId,
        eventType: row.eventType,
        attempt: nextAttempt,
        delayMs,
        reason: formatted,
      });
    }
  }

  private async loop(): Promise<void> {
    try {
      while (!this.stopping) {
        try {
          await this.runOnce();
        } catch (error) {
          logger.error('Outbox dispatcher cycle failed', {
            reason: sanitizeErrorMessage(error),
          });
        }
        if (!this.stopping) {
          await this.sleep(this.settings.pollIntervalMs);
        }
      }
    } finally {
      this.running = false;
      this.wakeSleep = null;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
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
    this.wakeSleep?.();
  }
}

export const outboxDispatcher = new OutboxDispatcher();

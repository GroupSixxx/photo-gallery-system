import { Prisma, type CommentTargetType } from '@prisma/client';
import {
  parseTargetEventMessage,
  type NormalizedTargetDeletedEvent,
} from '../events/target-events.schema';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { commentRepository } from '../repositories/comment.repository';
import { processedTargetEventRepository } from '../repositories/processed-target-event.repository';
import { isProcessedTargetEventDuplicateViolation } from '../utils/prisma-errors';

export type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    maxWait?: number;
    timeout?: number;
  },
) => Promise<T>;

export type TargetEventDecision =
  | { action: 'ack'; outcome: 'applied' | 'duplicate' | 'ignored' }
  | { action: 'retry'; reasonCode: 'TARGET_CLEANUP_DB_ERROR' }
  | {
      action: 'dlq';
      reasonCode: 'INVALID_JSON' | 'INVALID_EVENT' | 'TARGET_CLEANUP_DB_ERROR';
    };

export interface TargetEventsServiceDependencies {
  comments?: Pick<typeof commentRepository, 'lockTarget' | 'softDeleteAllForTarget'>;
  processedEvents?: Pick<typeof processedTargetEventRepository, 'record'>;
  transact?: TransactionRunner;
  clock?: () => Date;
  log?: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;
}

const defaultTransact: TransactionRunner = (callback, options) =>
  prisma.$transaction(callback, { isolationLevel: 'ReadCommitted', ...options });

/**
 * Process consumed `album.deleted` and `media.deleted` events idempotently.
 *
 * For each target-deletion event, acquires the canonical per-target advisory
 * lock, records the `eventId` and deletion tombstone in `processed_target_events`,
 * and soft-deletes all active comments on that target in one READ COMMITTED
 * transaction without emitting `comment.deleted` cascade events.
 */
export class TargetEventsService {
  private readonly comments: Pick<
    typeof commentRepository,
    'lockTarget' | 'softDeleteAllForTarget'
  >;
  private readonly processedEvents: Pick<typeof processedTargetEventRepository, 'record'>;
  private readonly transact: TransactionRunner;
  private readonly clock: () => Date;
  private readonly log: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

  constructor(dependencies: TargetEventsServiceDependencies = {}) {
    this.comments = dependencies.comments ?? commentRepository;
    this.processedEvents = dependencies.processedEvents ?? processedTargetEventRepository;
    this.transact = dependencies.transact ?? defaultTransact;
    this.clock = dependencies.clock ?? (() => new Date());
    this.log = dependencies.log ?? logger;
  }

  async ingestEvent(
    rawBody: Buffer,
    expectedTargetType: CommentTargetType,
    retryCount: number,
    maxRetries: number,
  ): Promise<TargetEventDecision> {
    const parsed = parseTargetEventMessage(rawBody, expectedTargetType);

    if (parsed.kind === 'invalid') {
      this.log.warn('Dead-lettering invalid target event message', {
        expectedTargetType,
        reasonCode: parsed.reasonCode,
      });
      return { action: 'dlq', reasonCode: parsed.reasonCode };
    }

    if (parsed.kind === 'ignored') {
      this.log.debug('Ignoring non-deletion target event', {
        expectedTargetType,
        eventId: parsed.eventId,
        eventType: parsed.eventType,
      });
      return { action: 'ack', outcome: 'ignored' };
    }

    try {
      const outcome = await this.applyDeletedEvent(parsed.event);
      this.log.info('Processed target deletion event', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        targetType: parsed.event.targetType,
        targetId: parsed.event.targetId,
        outcome,
      });
      return { action: 'ack', outcome };
    } catch (error) {
      this.log.error('Target deletion cleanup failed', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        targetType: parsed.event.targetType,
        targetId: parsed.event.targetId,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });

      if (retryCount >= maxRetries) {
        return { action: 'dlq', reasonCode: 'TARGET_CLEANUP_DB_ERROR' };
      }
      return { action: 'retry', reasonCode: 'TARGET_CLEANUP_DB_ERROR' };
    }
  }

  private async applyDeletedEvent(
    event: NormalizedTargetDeletedEvent,
  ): Promise<'applied' | 'duplicate'> {
    try {
      return await this.transact(
        async (tx) => {
          await this.comments.lockTarget(event.targetType, event.targetId, tx);

          const inserted = await this.processedEvents.record(
            {
              eventId: event.eventId,
              eventType: event.eventType,
              eventVersion: event.eventVersion,
              targetType: event.targetType,
              targetId: event.targetId,
              processedAt: this.clock(),
            },
            tx,
          );
          if (!inserted) {
            return 'duplicate';
          }

          await this.comments.softDeleteAllForTarget(
            event.targetType,
            event.targetId,
            event.deletedAt,
            tx,
          );

          return 'applied';
        },
        { isolationLevel: 'ReadCommitted' },
      );
    } catch (error) {
      if (isProcessedTargetEventDuplicateViolation(error)) {
        return 'duplicate';
      }
      throw error;
    }
  }
}

export const targetEventsService = new TargetEventsService();

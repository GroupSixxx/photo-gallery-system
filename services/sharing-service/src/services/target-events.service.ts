import { randomUUID } from 'node:crypto';
import { Prisma, type ShareResourceType } from '@prisma/client';
import {
  parseTargetEventMessage,
  type NormalizedTargetDeletedEvent,
} from '../events/target-events.schema';
import { SHARING_EVENT_TYPES } from '../events/types';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { outboxEventRepository } from '../repositories/outbox.repository';
import { processedTargetEventRepository } from '../repositories/processed-target-event.repository';
import { shareRepository } from '../repositories/share.repository';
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
  shares?: Pick<typeof shareRepository, 'lockResource' | 'revokeAllForResource'>;
  processedEvents?: Pick<typeof processedTargetEventRepository, 'record'>;
  outbox?: Pick<typeof outboxEventRepository, 'enqueue'>;
  transact?: TransactionRunner;
  clock?: () => Date;
  generateId?: () => string;
  log?: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;
}

const defaultTransact: TransactionRunner = (callback, options) =>
  prisma.$transaction(callback, { isolationLevel: 'ReadCommitted', ...options });

/**
 * Process consumed `album.deleted` and `media.deleted` events idempotently.
 *
 * Acquires the canonical per-resource advisory lock, records the `eventId` and
 * deletion tombstone in `processed_target_events`, revokes all active shares
 * for that deleted resource, and atomically writes `sharing.revoked` outbox
 * events for each affected share inside one READ COMMITTED transaction.
 */
export class TargetEventsService {
  private readonly shares: Pick<
    typeof shareRepository,
    'lockResource' | 'revokeAllForResource'
  >;
  private readonly processedEvents: Pick<typeof processedTargetEventRepository, 'record'>;
  private readonly outbox: Pick<typeof outboxEventRepository, 'enqueue'>;
  private readonly transact: TransactionRunner;
  private readonly clock: () => Date;
  private readonly generateId: () => string;
  private readonly log: Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

  constructor(dependencies: TargetEventsServiceDependencies = {}) {
    this.shares = dependencies.shares ?? shareRepository;
    this.processedEvents = dependencies.processedEvents ?? processedTargetEventRepository;
    this.outbox = dependencies.outbox ?? outboxEventRepository;
    this.transact = dependencies.transact ?? defaultTransact;
    this.clock = dependencies.clock ?? (() => new Date());
    this.generateId = dependencies.generateId ?? (() => randomUUID());
    this.log = dependencies.log ?? logger;
  }

  async ingestEvent(
    rawBody: Buffer,
    expectedResourceType: ShareResourceType,
    retryCount: number,
    maxRetries: number,
  ): Promise<TargetEventDecision> {
    const parsed = parseTargetEventMessage(rawBody, expectedResourceType);

    if (parsed.kind === 'invalid') {
      this.log.warn('Dead-lettering invalid target event message', {
        expectedResourceType,
        reasonCode: parsed.reasonCode,
      });
      return { action: 'dlq', reasonCode: parsed.reasonCode };
    }

    if (parsed.kind === 'ignored') {
      this.log.debug('Ignoring non-deletion target event', {
        expectedResourceType,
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
        resourceType: parsed.event.resourceType,
        resourceId: parsed.event.resourceId,
        outcome,
      });
      return { action: 'ack', outcome };
    } catch (error) {
      if (isProcessedTargetEventDuplicateViolation(error)) {
        this.log.info('Target deletion event already processed (concurrent duplicate)', {
          eventId: parsed.event.eventId,
          eventType: parsed.event.eventType,
          resourceType: parsed.event.resourceType,
          resourceId: parsed.event.resourceId,
        });
        return { action: 'ack', outcome: 'duplicate' };
      }

      const reasonCode = 'TARGET_CLEANUP_DB_ERROR' as const;
      if (retryCount >= maxRetries) {
        this.log.error('Target deletion cleanup exhausted retries; dead-lettering message', {
          eventId: parsed.event.eventId,
          eventType: parsed.event.eventType,
          resourceType: parsed.event.resourceType,
          resourceId: parsed.event.resourceId,
          retryCount,
          reason: error instanceof Error ? error.message : 'unknown',
        });
        return { action: 'dlq', reasonCode };
      }

      this.log.warn('Target deletion cleanup failed; scheduling retry', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        resourceType: parsed.event.resourceType,
        resourceId: parsed.event.resourceId,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      return { action: 'retry', reasonCode };
    }
  }

  async applyDeletedEvent(
    event: NormalizedTargetDeletedEvent,
  ): Promise<'applied' | 'duplicate'> {
    const now = this.clock();

    return this.transact(
      async (tx) => {
        await this.shares.lockResource(event.resourceType, event.resourceId, tx);

        const inserted = await this.processedEvents.record(
          {
            eventId: event.eventId,
            eventType: event.eventType,
            eventVersion: event.eventVersion,
            resourceType: event.resourceType,
            resourceId: event.resourceId,
            processedAt: now,
          },
          tx,
        );

        if (!inserted) {
          return 'duplicate';
        }

        const revokedShareIds = await this.shares.revokeAllForResource(
          event.resourceType,
          event.resourceId,
          now,
          tx,
        );

        for (const shareId of revokedShareIds) {
          await this.outbox.enqueue(
            {
              eventId: this.generateId(),
              eventType: SHARING_EVENT_TYPES.REVOKED,
              correlationId: event.correlationId,
              occurredAt: now,
              payload: {
                shareId,
                resourceType: event.resourceType,
                resourceId: event.resourceId,
                revokedAt: now.toISOString(),
              },
            },
            tx,
          );
        }

        return 'applied';
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}

export const targetEventsService = new TargetEventsService();

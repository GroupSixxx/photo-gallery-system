import { Prisma, type AuthOutboxEvent } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface ClaimOutboxOptions {
  workerId: string;
  batchSize: number;
  leaseMs: number;
  now?: Date;
}

export interface LockFencedInput {
  eventId: string;
  lockToken: string;
}

export interface MarkPublishedInput extends LockFencedInput {
  now?: Date;
}

export interface MarkFailureInput extends LockFencedInput {
  error: string;
}

export interface MarkRetryInput extends MarkFailureInput {
  nextAttemptAt: Date;
}

export interface OutboxRepository {
  claimBatch(options: ClaimOutboxOptions): Promise<AuthOutboxEvent[]>;
  markPublished(input: MarkPublishedInput): Promise<boolean>;
  markRetry(input: MarkRetryInput): Promise<boolean>;
  markFailed(input: MarkFailureInput): Promise<boolean>;
  releaseClaim(input: LockFencedInput): Promise<boolean>;
  deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number>;
}

/**
 * PostgreSQL-backed transactional outbox repository.
 *
 * Claiming uses a single short transaction with `FOR UPDATE SKIP LOCKED` and
 * parameterized SQL so multiple service instances can poll safely without
 * handing the same row to two workers. Every subsequent state transition is
 * fenced on the row's `lock_token`; a worker whose lease expired cannot
 * overwrite a newer claim.
 */
export const outboxRepository: OutboxRepository = {
  async claimBatch(options: ClaimOutboxOptions): Promise<AuthOutboxEvent[]> {
    const now = options.now ?? new Date();
    const lockedUntil = new Date(now.getTime() + options.leaseMs);

    const rows = await prisma.$transaction(
      async (tx) => {
        return tx.$queryRaw<AuthOutboxEvent[]>(Prisma.sql`
          WITH candidates AS (
            SELECT event_id
            FROM auth_outbox_events
            WHERE (
              (status = 'PENDING' AND next_attempt_at <= ${now})
              OR (
                status = 'PROCESSING'
                AND (locked_until IS NULL OR locked_until <= ${now})
              )
            )
            ORDER BY sequence ASC
            FOR UPDATE SKIP LOCKED
            LIMIT ${options.batchSize}
          )
          UPDATE auth_outbox_events AS outbox
          SET status = 'PROCESSING'::"OutboxEventStatus",
              locked_by = ${options.workerId},
              lock_token = gen_random_uuid(),
              locked_until = ${lockedUntil}
          FROM candidates
          WHERE outbox.event_id = candidates.event_id
          RETURNING
            outbox.event_id AS "eventId",
            outbox.sequence AS "sequence",
            outbox.event_type AS "eventType",
            outbox.event_version AS "eventVersion",
            outbox.occurred_at AS "occurredAt",
            outbox.payload AS "payload",
            outbox.status AS "status",
            outbox.attempt_count AS "attemptCount",
            outbox.next_attempt_at AS "nextAttemptAt",
            outbox.locked_by AS "lockedBy",
            outbox.lock_token AS "lockToken",
            outbox.locked_until AS "lockedUntil",
            outbox.last_error AS "lastError",
            outbox.created_at AS "createdAt",
            outbox.published_at AS "publishedAt"
        `);
      },
      { maxWait: 5_000, timeout: 5_000 },
    );

    // RETURNING does not guarantee order; restore claim sequence order.
    return rows.sort((left, right) => {
      if (left.sequence < right.sequence) return -1;
      if (left.sequence > right.sequence) return 1;
      return 0;
    });
  },

  async markPublished(input: MarkPublishedInput): Promise<boolean> {
    const now = input.now ?? new Date();
    const updated = await prisma.authOutboxEvent.updateMany({
      where: {
        eventId: input.eventId,
        status: 'PROCESSING',
        lockToken: input.lockToken,
      },
      data: {
        status: 'PUBLISHED',
        publishedAt: now,
        lockedBy: null,
        lockToken: null,
        lockedUntil: null,
        lastError: null,
      },
    });
    return updated.count === 1;
  },

  async markRetry(input: MarkRetryInput): Promise<boolean> {
    const updated = await prisma.authOutboxEvent.updateMany({
      where: {
        eventId: input.eventId,
        status: 'PROCESSING',
        lockToken: input.lockToken,
      },
      data: {
        status: 'PENDING',
        attemptCount: { increment: 1 },
        nextAttemptAt: input.nextAttemptAt,
        lockedBy: null,
        lockToken: null,
        lockedUntil: null,
        lastError: input.error,
      },
    });
    return updated.count === 1;
  },

  async markFailed(input: MarkFailureInput): Promise<boolean> {
    const updated = await prisma.authOutboxEvent.updateMany({
      where: {
        eventId: input.eventId,
        status: 'PROCESSING',
        lockToken: input.lockToken,
      },
      data: {
        status: 'FAILED',
        attemptCount: { increment: 1 },
        lockedBy: null,
        lockToken: null,
        lockedUntil: null,
        lastError: input.error,
      },
    });
    return updated.count === 1;
  },

  async releaseClaim(input: LockFencedInput): Promise<boolean> {
    const updated = await prisma.authOutboxEvent.updateMany({
      where: {
        eventId: input.eventId,
        status: 'PROCESSING',
        lockToken: input.lockToken,
      },
      data: {
        status: 'PENDING',
        lockedBy: null,
        lockToken: null,
        lockedUntil: null,
      },
    });
    return updated.count === 1;
  },

  async deletePublishedBefore(cutoff: Date, batchSize: number): Promise<number> {
    return prisma.$transaction(
      async (tx) => {
        const deleted = await tx.$queryRaw<Array<{ eventId: string }>>(Prisma.sql`
          DELETE FROM auth_outbox_events
          WHERE event_id IN (
            SELECT event_id
            FROM auth_outbox_events
            WHERE status = 'PUBLISHED'
              AND published_at IS NOT NULL
              AND published_at < ${cutoff}
            ORDER BY published_at ASC, sequence ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
          RETURNING event_id AS "eventId"
        `);
        return deleted.length;
      },
      { maxWait: 5_000, timeout: 5_000 },
    );
  },
};

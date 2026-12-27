import type { CommentTargetType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface RecordProcessedTargetEventInput {
  eventId: string;
  eventType: string;
  eventVersion: number;
  targetType: CommentTargetType | null;
  targetId: string | null;
  processedAt?: Date;
}

/**
 * Idempotency and deletion-tombstone ledger for consumed Album/Media events.
 *
 * `record` uses `INSERT ... ON CONFLICT DO NOTHING` (`skipDuplicates: true`)
 * so duplicate deliveries are detected inside the caller's transaction without
 * raising a constraint error that would abort the PostgreSQL transaction.
 * Tombstone rows for deleted targets are kept permanently so concurrent or
 * subsequent `createComment` calls cannot resurrect comments on deleted items.
 */
export const processedTargetEventRepository = {
  async record(
    input: RecordProcessedTargetEventInput,
    client: DbClient = prisma,
  ): Promise<boolean> {
    const inserted = await client.processedTargetEvent.createMany({
      data: [
        {
          eventId: input.eventId,
          eventType: input.eventType,
          eventVersion: input.eventVersion,
          targetType: input.targetType,
          targetId: input.targetId,
          ...(input.processedAt ? { processedAt: input.processedAt } : {}),
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  },

  async hasDeletionTombstone(
    targetType: CommentTargetType,
    targetId: string,
    client: DbClient = prisma,
  ): Promise<boolean> {
    const eventType = targetType === 'ALBUM' ? 'album.deleted' : 'media.deleted';
    const existing = await client.processedTargetEvent.findFirst({
      where: {
        targetType,
        targetId,
        eventType,
      },
      select: { eventId: true },
    });
    return existing !== null;
  },
};

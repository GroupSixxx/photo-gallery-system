import type { ProcessedMediaEvent } from '@prisma/client';
import { MEDIA_DELETED_EVENT } from '../events/media-events.schema';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';


export interface ProcessedMediaEventInput {
  eventId: string;
  eventType: string;
  eventVersion: number;
  mediaId?: string | null;
  processedAt?: Date;
}

/**
 * Idempotency ledger for consumed Media domain events. The eventId primary key
 * enforces deduplication; recording it in the same transaction as membership
 * cleanup makes duplicate/redelivered events safe.
 */
export const processedMediaEventRepository = {
  async record(
    input: ProcessedMediaEventInput,
    client: DbClient = prisma,
  ): Promise<boolean> {
    const result = await client.processedMediaEvent.createMany({
      data: [
        {
          eventId: input.eventId,
          eventType: input.eventType,
          eventVersion: input.eventVersion,
          ...(input.mediaId !== undefined ? { mediaId: input.mediaId } : {}),
          ...(input.processedAt !== undefined ? { processedAt: input.processedAt } : {}),
        },
      ],
      skipDuplicates: true,
    });
    return result.count === 1;
  },

  async findByEventId(
    eventId: string,
    client: DbClient = prisma,
  ): Promise<ProcessedMediaEvent | null> {
    return client.processedMediaEvent.findUnique({ where: { eventId } });
  },

  /**
   * Persistent deletion tombstone lookup. `processed_media_events` rows are
   * retained indefinitely, so a `media.deleted` record prevents any later add
   * from recreating membership for the deleted media id.
   */
  async hasDeletionTombstone(
    mediaId: string,
    client: DbClient = prisma,
  ): Promise<boolean> {
    const existing = await client.processedMediaEvent.findFirst({
      where: { mediaId, eventType: MEDIA_DELETED_EVENT },
      select: { eventId: true },
    });
    return existing !== null;
  },
};

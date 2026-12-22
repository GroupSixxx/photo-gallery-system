import type { ProcessedMediaEvent } from '@prisma/client';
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
};

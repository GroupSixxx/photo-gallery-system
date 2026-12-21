import type { ProcessedAuthEvent } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface ProcessedAuthEventInput {
  eventId: string;
  eventType: string;
  eventVersion: number;
  userId?: string | null;
  processedAt?: Date;
}

/**
 * Idempotency ledger repository for Part 2. The `eventId` primary key enforces
 * deduplication; inserting this row in the same transaction as the state
 * change makes duplicate/redelivered events safe.
 */
export const processedAuthEventRepository = {
  async record(
    input: ProcessedAuthEventInput,
    client: DbClient = prisma,
  ): Promise<ProcessedAuthEvent> {
    return client.processedAuthEvent.create({
      data: {
        eventId: input.eventId,
        eventType: input.eventType,
        eventVersion: input.eventVersion,
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        ...(input.processedAt !== undefined ? { processedAt: input.processedAt } : {}),
      },
    });
  },

  async findByEventId(
    eventId: string,
    client: DbClient = prisma,
  ): Promise<ProcessedAuthEvent | null> {
    return client.processedAuthEvent.findUnique({ where: { eventId } });
  },
};

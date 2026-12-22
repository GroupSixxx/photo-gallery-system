import type { ShareResourceType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface RecordProcessedTargetEventInput {
  eventId: string;
  eventType: string;
  eventVersion: number;
  resourceType: ShareResourceType | null;
  resourceId: string | null;
  processedAt?: Date;
}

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
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          ...(input.processedAt ? { processedAt: input.processedAt } : {}),
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  },

  async hasDeletionTombstone(
    resourceType: ShareResourceType,
    resourceId: string,
    client: DbClient = prisma,
  ): Promise<boolean> {
    const eventType = resourceType === 'ALBUM' ? 'album.deleted' : 'media.deleted';
    const existing = await client.processedTargetEvent.findFirst({
      where: {
        resourceType,
        resourceId,
        eventType,
      },
      select: { eventId: true },
    });
    return existing !== null;
  },
};

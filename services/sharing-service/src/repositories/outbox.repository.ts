import type { Prisma, SharingOutboxEvent } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface EnqueueSharingOutboxInput {
  eventId: string;
  eventType: string;
  eventVersion?: number;
  correlationId?: string;
  occurredAt: Date;
  payload: Prisma.InputJsonValue;
}

export const outboxEventRepository = {
  async enqueue(
    input: EnqueueSharingOutboxInput,
    client: DbClient = prisma,
  ): Promise<SharingOutboxEvent> {
    return client.sharingOutboxEvent.create({
      data: {
        eventId: input.eventId,
        eventType: input.eventType,
        eventVersion: input.eventVersion ?? 1,
        correlationId: input.correlationId ?? null,
        occurredAt: input.occurredAt,
        payload: input.payload,
      },
    });
  },
};

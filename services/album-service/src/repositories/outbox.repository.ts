import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface EnqueueOutboxEventInput {
  eventId: string;
  eventType: string;
  eventVersion: number;
  correlationId?: string | null;
  occurredAt: Date;
  payload: Prisma.InputJsonValue;
}

/**
 * Transactional outbox enqueue helper. Callers pass the same Prisma
 * transaction client used for the domain mutation so both commit or roll back
 * together.
 */
export const outboxEventRepository = {
  async enqueue(input: EnqueueOutboxEventInput, client: DbClient = prisma) {
    return client.albumOutboxEvent.create({
      data: {
        eventId: input.eventId,
        eventType: input.eventType,
        eventVersion: input.eventVersion,
        correlationId: input.correlationId ?? null,
        occurredAt: input.occurredAt,
        payload: input.payload,
        status: 'PENDING',
        nextAttemptAt: input.occurredAt,
      },
    });
  },
};

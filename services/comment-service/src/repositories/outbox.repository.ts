import type { CommentOutboxEvent, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface EnqueueCommentOutboxInput {
  eventId: string;
  eventType: string;
  eventVersion?: number;
  correlationId?: string;
  occurredAt: Date;
  payload: Prisma.InputJsonValue;
}

export const outboxEventRepository = {
  async enqueue(
    input: EnqueueCommentOutboxInput,
    client: DbClient = prisma,
  ): Promise<CommentOutboxEvent> {
    return client.commentOutboxEvent.create({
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

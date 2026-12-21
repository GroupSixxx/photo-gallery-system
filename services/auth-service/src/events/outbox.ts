import { randomUUID } from 'node:crypto';
import type { AuthOutboxEvent, Prisma } from '@prisma/client';
import type { AuthEventPayloadMap, EmittableAuthEventType } from './types';

export interface EnqueueAuthEventInput<T extends EmittableAuthEventType> {
  eventType: T;
  payload: AuthEventPayloadMap[T];
  occurredAt: Date;
  /** Optional stable id for tests; production calls generate a fresh UUID. */
  eventId?: string;
}

/**
 * Insert an auth domain event into the transactional outbox.
 *
 * Callers MUST pass the Prisma transaction client from the same transaction
 * that performs the business mutation. If this insert fails, the surrounding
 * transaction rolls back (and vice versa), so business state and its event can
 * never diverge.
 */
export async function enqueueAuthEvent<T extends EmittableAuthEventType>(
  tx: Prisma.TransactionClient,
  input: EnqueueAuthEventInput<T>,
): Promise<AuthOutboxEvent> {
  if (!(input.occurredAt instanceof Date) || Number.isNaN(input.occurredAt.getTime())) {
    throw new Error('Outbox event occurredAt must be a valid Date');
  }

  return tx.authOutboxEvent.create({
    data: {
      eventId: input.eventId ?? randomUUID(),
      eventType: input.eventType,
      eventVersion: 1,
      occurredAt: input.occurredAt,
      payload: input.payload as unknown as Prisma.InputJsonValue,
      status: 'PENDING',
      nextAttemptAt: input.occurredAt,
    },
  });
}

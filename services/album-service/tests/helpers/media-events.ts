import { randomUUID } from 'node:crypto';

export const TEST_MEDIA_EVENT_MEDIA_ID = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
export const TEST_MEDIA_EVENT_OWNER_ID = '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b';

export interface MediaDeletedEventInput {
  eventId?: string;
  eventType?: string;
  occurredAt?: string;
  service?: string;
  version?: number;
  correlationId?: string;
  data?: Record<string, unknown>;
}

export function makeMediaEvent(input: MediaDeletedEventInput = {}): Record<string, unknown> {
  return {
    eventId: input.eventId ?? randomUUID(),
    eventType: input.eventType ?? 'media.deleted',
    occurredAt: input.occurredAt ?? '2026-12-21T13:10:00.000Z',
    service: input.service ?? 'media-service',
    version: input.version ?? 1,
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    data: input.data ?? {
      mediaId: TEST_MEDIA_EVENT_MEDIA_ID,
      ownerId: TEST_MEDIA_EVENT_OWNER_ID,
      deletedAt: '2026-12-21T13:10:00.000Z',
    },
  };
}

export function eventBody(event: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(event), 'utf8');
}

/** Build a raw album event message body matching the outbox envelope. */
export function makeAlbumEventBody(
  eventType: string,
  data: Record<string, unknown>,
  options: { eventId?: string; correlationId?: string } = {},
): Buffer {
  return eventBody({
    eventId: options.eventId ?? randomUUID(),
    eventType,
    occurredAt: '2026-12-21T12:30:00.000Z',
    service: 'album-service',
    version: 1,
    ...(options.correlationId ? { correlationId: options.correlationId } : {}),
    data,
  });
}

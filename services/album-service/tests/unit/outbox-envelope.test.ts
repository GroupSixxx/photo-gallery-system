import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { serializeOutboxEvent, type OutboxEnvelopeSource } from '../../src/events/envelope';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import { ALBUM_EVENT_TYPES } from '../../src/events/types';

const ALBUM_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const OWNER_ID = '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b';
const MEDIA_ID = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const ISO = '2026-12-21T12:30:00.000Z';

function source(
  eventType: string,
  payload: Record<string, unknown>,
  overrides: Partial<OutboxEnvelopeSource> = {},
): OutboxEnvelopeSource {
  return {
    eventId: randomUUID(),
    eventType,
    eventVersion: 1,
    occurredAt: new Date(ISO),
    payload,
    ...overrides,
  };
}

function expectPermanent(
  input: OutboxEnvelopeSource,
  code: string,
): void {
  let thrown: unknown;
  try {
    serializeOutboxEvent(input);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(PermanentOutboxError);
  expect((thrown as PermanentOutboxError).code).toBe(code);
}

describe('Album outbox envelope serialization', () => {
  const validCases: Array<{
    eventType: string;
    payload: Record<string, unknown>;
  }> = [
    {
      eventType: ALBUM_EVENT_TYPES.CREATED,
      payload: { albumId: ALBUM_ID, ownerId: OWNER_ID, title: 'Summer Trip', createdAt: ISO },
    },
    {
      eventType: ALBUM_EVENT_TYPES.UPDATED,
      payload: {
        albumId: ALBUM_ID,
        ownerId: OWNER_ID,
        changedFields: ['title', 'description'],
        updatedAt: ISO,
      },
    },
    {
      eventType: ALBUM_EVENT_TYPES.DELETED,
      payload: { albumId: ALBUM_ID, ownerId: OWNER_ID, deletedAt: ISO },
    },
    {
      eventType: ALBUM_EVENT_TYPES.MEDIA_ADDED,
      payload: {
        albumId: ALBUM_ID,
        mediaId: MEDIA_ID,
        ownerId: OWNER_ID,
        position: 0,
        addedAt: ISO,
      },
    },
    {
      eventType: ALBUM_EVENT_TYPES.MEDIA_REMOVED,
      payload: { albumId: ALBUM_ID, mediaId: MEDIA_ID, ownerId: OWNER_ID, removedAt: ISO },
    },
    {
      eventType: ALBUM_EVENT_TYPES.MEDIA_REORDERED,
      payload: {
        albumId: ALBUM_ID,
        ownerId: OWNER_ID,
        orderedMediaIds: [MEDIA_ID],
        reorderedAt: ISO,
      },
    },
  ];

  it('serializes all six documented album events with exact routing keys and envelopes', () => {
    for (const entry of validCases) {
      const eventId = randomUUID();
      const serialized = serializeOutboxEvent(
        source(entry.eventType, entry.payload, { eventId, correlationId: 'req-123' }),
      );

      expect(serialized.routingKey).toBe(entry.eventType);
      expect(serialized.envelope).toEqual({
        eventId,
        eventType: entry.eventType,
        occurredAt: ISO,
        service: 'album-service',
        version: 1,
        correlationId: 'req-123',
        data: entry.payload,
      });
      expect(JSON.parse(serialized.body.toString('utf8'))).toEqual(serialized.envelope);
    }
  });

  it('omits correlationId when absent and accepts an empty orderedMediaIds array', () => {
    const serialized = serializeOutboxEvent(
      source(ALBUM_EVENT_TYPES.MEDIA_REORDERED, {
        albumId: ALBUM_ID,
        ownerId: OWNER_ID,
        orderedMediaIds: [],
        reorderedAt: ISO,
      }),
    );
    expect(serialized.envelope.correlationId).toBeUndefined();
    expect('correlationId' in serialized.envelope).toBe(false);
  });

  it('rejects invalid envelope ids, event types, versions, dates and correlation ids', () => {
    const payload = { albumId: ALBUM_ID, ownerId: OWNER_ID, deletedAt: ISO };
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, payload, { eventId: 'not-a-uuid' }),
      'INVALID_ENVELOPE',
    );
    expectPermanent(
      source('album.unknown', payload),
      'INVALID_EVENT_TYPE',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, payload, { eventVersion: 2 }),
      'UNSUPPORTED_EVENT_VERSION',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, payload, { occurredAt: new Date('invalid') }),
      'INVALID_ENVELOPE',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, payload, { correlationId: '' }),
      'INVALID_ENVELOPE',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, payload, { correlationId: 'x'.repeat(129) }),
      'INVALID_ENVELOPE',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, null as unknown as Record<string, unknown>),
      'INVALID_PAYLOAD',
    );
  });

  it('validates event-specific payload fields strictly', () => {
    const base = { albumId: ALBUM_ID, ownerId: OWNER_ID };
    expectPermanent(
      source(ALBUM_EVENT_TYPES.CREATED, { ...base, title: '', createdAt: ISO }),
      'INVALID_PAYLOAD',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.CREATED, { ...base, title: 'x', createdAt: 'not-a-date' }),
      'INVALID_PAYLOAD',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.UPDATED, {
        ...base,
        changedFields: [],
        updatedAt: ISO,
      }),
      'INVALID_PAYLOAD',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.MEDIA_ADDED, {
        ...base,
        mediaId: MEDIA_ID,
        position: -1,
        addedAt: ISO,
      }),
      'INVALID_PAYLOAD',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.MEDIA_REORDERED, {
        ...base,
        orderedMediaIds: ['not-a-uuid'],
        reorderedAt: ISO,
      }),
      'INVALID_PAYLOAD',
    );
    expectPermanent(
      source(ALBUM_EVENT_TYPES.DELETED, { ...base, albumId: 'not-a-uuid', deletedAt: ISO }),
      'INVALID_PAYLOAD',
    );
  });
});

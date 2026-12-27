import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { serializeOutboxEvent } from '../../src/events/envelope';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import { SHARING_EVENT_TYPES } from '../../src/events/types';

describe('Sharing outbox event serialization', () => {
  it('serializes sharing.created, sharing.updated, and sharing.revoked envelopes', () => {
    const occurredAt = new Date('2026-12-22T15:00:00.000Z');
    const shareId = randomUUID();
    const resourceId = randomUUID();
    const ownerId = randomUUID();

    const created = serializeOutboxEvent({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.CREATED,
      eventVersion: 1,
      correlationId: 'req-1',
      occurredAt,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        ownerId,
        recipientUserId: null,
        permission: 'VIEW',
        expiresAt: null,
        isPublic: true,
        createdAt: occurredAt.toISOString(),
      },
    });
    expect(created.routingKey).toBe('sharing.created');
    expect(created.envelope.service).toBe('sharing-service');
    expect(created.envelope.correlationId).toBe('req-1');

    const updated = serializeOutboxEvent({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.UPDATED,
      eventVersion: 1,
      occurredAt,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        permission: 'EDIT',
        expiresAt: null,
        updatedAt: occurredAt.toISOString(),
      },
    });
    expect(updated.routingKey).toBe('sharing.updated');

    const revoked = serializeOutboxEvent({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.REVOKED,
      eventVersion: 1,
      occurredAt,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        revokedAt: occurredAt.toISOString(),
      },
    });
    expect(revoked.routingKey).toBe('sharing.revoked');
  });

  it('rejects unsupported event types and invalid payloads permanently', () => {
    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: 'sharing.unknown',
        eventVersion: 1,
        occurredAt: new Date(),
        payload: {},
      }),
    ).toThrow(PermanentOutboxError);

    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: SHARING_EVENT_TYPES.CREATED,
        eventVersion: 1,
        occurredAt: new Date(),
        payload: { shareId: 'bad-uuid' },
      }),
    ).toThrow(PermanentOutboxError);
  });
});

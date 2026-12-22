import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  COMMENT_EVENT_SERVICE,
  COMMENT_EVENT_VERSION,
  serializeOutboxEvent,
} from '../../src/events/envelope';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import { COMMENT_EVENT_TYPES } from '../../src/events/types';

describe('serializeOutboxEvent', () => {
  it('serializes comment.created, comment.updated, and comment.deleted with standard envelope', () => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    const eventId = randomUUID();
    const commentId = randomUUID();
    const authorId = randomUUID();
    const targetId = randomUUID();

    const created = serializeOutboxEvent({
      eventId,
      eventType: COMMENT_EVENT_TYPES.CREATED,
      eventVersion: 1,
      correlationId: 'req-abc',
      occurredAt: now,
      payload: {
        commentId,
        authorId,
        targetType: 'MEDIA',
        targetId,
        createdAt: now.toISOString(),
      },
    });

    expect(created.routingKey).toBe('comment.created');
    expect(created.envelope).toEqual({
      eventId,
      eventType: 'comment.created',
      occurredAt: '2026-12-22T12:00:00.000Z',
      service: COMMENT_EVENT_SERVICE,
      version: COMMENT_EVENT_VERSION,
      correlationId: 'req-abc',
      data: {
        commentId,
        authorId,
        targetType: 'MEDIA',
        targetId,
        createdAt: '2026-12-22T12:00:00.000Z',
      },
    });

    const updated = serializeOutboxEvent({
      eventId: randomUUID(),
      eventType: COMMENT_EVENT_TYPES.UPDATED,
      eventVersion: 1,
      occurredAt: now,
      payload: {
        commentId,
        authorId,
        targetType: 'ALBUM',
        targetId,
        updatedAt: now.toISOString(),
      },
    });
    expect(updated.routingKey).toBe('comment.updated');
    expect(updated.envelope.correlationId).toBeUndefined();

    const deleted = serializeOutboxEvent({
      eventId: randomUUID(),
      eventType: COMMENT_EVENT_TYPES.DELETED,
      eventVersion: 1,
      occurredAt: now,
      payload: {
        commentId,
        authorId,
        targetType: 'MEDIA',
        targetId,
        deletedAt: now.toISOString(),
      },
    });
    expect(deleted.routingKey).toBe('comment.deleted');
  });

  it('throws PermanentOutboxError on unsupported event type, version, or invalid payload', () => {
    const now = new Date();
    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: 'comment.unknown',
        eventVersion: 1,
        occurredAt: now,
        payload: {},
      }),
    ).toThrow(PermanentOutboxError);

    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: COMMENT_EVENT_TYPES.CREATED,
        eventVersion: 2,
        occurredAt: now,
        payload: {},
      }),
    ).toThrow(PermanentOutboxError);

    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: COMMENT_EVENT_TYPES.CREATED,
        eventVersion: 1,
        occurredAt: now,
        payload: {
          commentId: 'not-a-uuid',
          authorId: randomUUID(),
          targetType: 'ALBUM',
          targetId: randomUUID(),
          createdAt: now.toISOString(),
        },
      }),
    ).toThrow(PermanentOutboxError);
  });
});

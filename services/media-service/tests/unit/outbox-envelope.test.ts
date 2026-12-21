import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { serializeOutboxEvent } from '../../src/events/envelope';
import { computeBackoffDelayMs, sanitizeErrorMessage } from '../../src/events/outbox-retry';
import { MEDIA_EVENT_TYPES } from '../../src/events/types';

describe('media outbox envelope', () => {
  it('serializes a valid media.processing_requested envelope with optional correlationId', () => {
    const eventId = randomUUID();
    const mediaId = randomUUID();
    const ownerId = randomUUID();
    const occurredAt = new Date('2026-12-21T12:00:00.000Z');

    const serialized = serializeOutboxEvent({
      eventId,
      eventType: MEDIA_EVENT_TYPES.PROCESSING_REQUESTED,
      eventVersion: 1,
      correlationId: 'req-12345678',
      occurredAt,
      payload: {
        mediaId,
        ownerId,
        originalObjectKey: `originals/${ownerId}/${mediaId}/original.jpg`,
        requestedVariants: ['thumbnail', 'display'],
        requestedAt: occurredAt.toISOString(),
      },
    });

    expect(serialized.routingKey).toBe('media.processing_requested');
    expect(serialized.envelope.service).toBe('media-service');
    expect(serialized.envelope.version).toBe(1);
    expect(serialized.envelope.correlationId).toBe('req-12345678');
    expect(JSON.parse(serialized.body.toString('utf8')).eventId).toBe(eventId);
  });

  it('rejects unsupported event types and invalid versions permanently', () => {
    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: 'media.unknown',
        eventVersion: 1,
        occurredAt: new Date(),
        payload: { mediaId: 'm', ownerId: 'o' },
      }),
    ).toThrow(/Unsupported media event type/);

    expect(() =>
      serializeOutboxEvent({
        eventId: randomUUID(),
        eventType: MEDIA_EVENT_TYPES.DELETED,
        eventVersion: 2,
        occurredAt: new Date(),
        payload: { mediaId: 'm', ownerId: 'o', deletedAt: new Date().toISOString() },
      }),
    ).toThrow(/Unsupported media event version/);
  });
});

describe('outbox retry helpers', () => {
  it('computes bounded exponential backoff with jitter', () => {
    expect(computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 60_000, random: () => 1 })).toBe(1000);
    expect(computeBackoffDelayMs(2, { baseMs: 1000, maxMs: 60_000, random: () => 1 })).toBe(2000);
    expect(computeBackoffDelayMs(2, { baseMs: 1000, maxMs: 60_000, random: () => 0 })).toBe(1000);
    expect(computeBackoffDelayMs(20, { baseMs: 1000, maxMs: 60_000, random: () => 1 })).toBe(
      60_000,
    );
  });

  it('redacts connection URLs and credentials from error messages', () => {
    const cleaned = sanitizeErrorMessage(
      new Error('Failed amqp://user:supersecret@rabbitmq:5672 password=abc'),
    );
    expect(cleaned).not.toContain('supersecret');
    expect(cleaned).not.toContain('password=abc');
    expect(cleaned).toContain('[redacted-url]');
  });
});

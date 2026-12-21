import type { AuthOutboxEvent } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { serializeOutboxEvent } from '../../src/events/envelope';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import { AUTH_EVENT_TYPES } from '../../src/events/types';

const EVENT_ID = 'f1d2c3b4-1111-4222-8333-444455556666';
const OCCURRED_AT = new Date('2026-12-21T12:00:00.000Z');

function source(overrides: Partial<AuthOutboxEvent> = {}): AuthOutboxEvent {
  return {
    eventId: EVENT_ID,
    sequence: 1n,
    eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
    eventVersion: 1,
    occurredAt: OCCURRED_AT,
    payload: {
      userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
      email: 'alice@example.com',
      registeredAt: OCCURRED_AT.toISOString(),
    },
    status: 'PENDING',
    attemptCount: 0,
    nextAttemptAt: OCCURRED_AT,
    lockedBy: null,
    lockToken: null,
    lockedUntil: null,
    lastError: null,
    createdAt: OCCURRED_AT,
    publishedAt: null,
    ...overrides,
  };
}

describe('outbox event envelope serialization', () => {
  it('rebuilds the contract envelope from stored row values', () => {
    const serialized = serializeOutboxEvent(source());
    expect(serialized.routingKey).toBe('auth.user.registered');
    expect(serialized.envelope).toEqual({
      eventId: EVENT_ID,
      eventType: 'auth.user.registered',
      occurredAt: '2026-12-21T12:00:00.000Z',
      service: 'auth-service',
      version: 1,
      data: {
        userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
        email: 'alice@example.com',
        registeredAt: '2026-12-21T12:00:00.000Z',
      },
    });
    expect(JSON.parse(serialized.body.toString('utf8'))).toEqual(serialized.envelope);
  });

  it('reuses the stored event id and timestamp rather than generating new values', () => {
    const first = serializeOutboxEvent(source({ attemptCount: 0 }));
    const retry = serializeOutboxEvent(source({ attemptCount: 3 }));
    expect(retry.envelope.eventId).toBe(first.envelope.eventId);
    expect(retry.envelope.occurredAt).toBe(first.envelope.occurredAt);
    expect(retry.body.equals(first.body)).toBe(true);
  });

  it('supports email_verified and password_reset payloads', () => {
    const verified = serializeOutboxEvent(
      source({
        eventType: AUTH_EVENT_TYPES.EMAIL_VERIFIED,
        payload: {
          userId: 'u1',
          email: 'alice@example.com',
          verifiedAt: OCCURRED_AT.toISOString(),
        },
      }),
    );
    expect(verified.routingKey).toBe('auth.user.email_verified');

    const reset = serializeOutboxEvent(
      source({
        eventType: AUTH_EVENT_TYPES.PASSWORD_RESET,
        payload: {
          userId: 'u1',
          email: 'alice@example.com',
          resetAt: OCCURRED_AT.toISOString(),
        },
      }),
    );
    expect(reset.routingKey).toBe('auth.user.password_reset');
  });

  it('rejects the reserved account_status_changed event as a permanent failure', () => {
    expect(() =>
      serializeOutboxEvent(
        source({
          eventType: AUTH_EVENT_TYPES.ACCOUNT_STATUS_CHANGED,
          payload: { userId: 'u1', email: 'alice@example.com' },
        }),
      ),
    ).toThrow(PermanentOutboxError);
  });

  it('rejects invalid ids, versions, timestamps and payload shapes permanently', () => {
    expect(() => serializeOutboxEvent(source({ eventId: 'not-a-uuid' }))).toThrow(
      /valid UUID/,
    );
    expect(() => serializeOutboxEvent(source({ eventVersion: 2 }))).toThrow(
      /version/,
    );
    expect(() => serializeOutboxEvent(source({ occurredAt: new Date('invalid') }))).toThrow(
      /occurredAt/,
    );
    expect(() => serializeOutboxEvent(source({ payload: 'not-an-object' }))).toThrow(
      /JSON object/,
    );
    expect(() =>
      serializeOutboxEvent(
        source({ payload: { userId: '', email: 'alice@example.com', registeredAt: 'bad' } }),
      ),
    ).toThrow(/userId/);
    expect(() =>
      serializeOutboxEvent(
        source({
          payload: {
            userId: 'u1',
            email: 'alice@example.com',
            registeredAt: 'not-a-date',
          },
        }),
      ),
    ).toThrow(/registeredAt/);
  });
});

import { describe, expect, it } from 'vitest';
import {
  parseAuthEventMessage,
  supportedAuthEventSchema,
} from '../../src/events/auth-events.schema';
import {
  eventBody,
  makeEmailVerifiedEvent,
  makeRegistrationEvent,
  TEST_EVENT_USER_ID,
} from '../helpers/auth-events';

describe('Auth event runtime validation', () => {
  it('accepts valid registration and email-verification envelopes without correlationId', () => {
    const registration = parseAuthEventMessage(eventBody(makeRegistrationEvent()));
    expect(registration).toMatchObject({
      kind: 'supported',
      event: {
        eventType: 'auth.user.registered',
        service: 'auth-service',
        version: 1,
        data: {
          userId: TEST_EVENT_USER_ID,
          email: 'alice@example.com',
          registeredAt: '2026-12-21T12:00:00.000Z',
        },
      },
    });

    const verified = parseAuthEventMessage(eventBody(makeEmailVerifiedEvent()));
    expect(verified).toMatchObject({
      kind: 'supported',
      event: {
        eventType: 'auth.user.email_verified',
        service: 'auth-service',
        version: 1,
        data: {
          userId: TEST_EVENT_USER_ID,
          email: 'alice@example.com',
          verifiedAt: '2026-12-21T12:05:00.000Z',
        },
      },
    });
  });

  it('accepts additive version-1 envelope and payload fields', () => {
    const event = makeRegistrationEvent({
      correlationId: 'corr-123',
      futureEnvelopeField: 'ignored',
      data: {
        userId: TEST_EVENT_USER_ID,
        email: 'alice@example.com',
        registeredAt: '2026-12-21T12:00:00.000Z',
        futurePayloadField: 42,
      },
    });
    const result = parseAuthEventMessage(eventBody(event));
    expect(result.kind).toBe('supported');
    if (result.kind === 'supported') {
      expect(result.event.eventId).toBe(event.eventId);
      expect(result.event.correlationId).toBe('corr-123');
    }

    const withCorrelation = supportedAuthEventSchema.safeParse(event);
    expect(withCorrelation.success).toBe(true);
  });

  it('rejects invalid UUIDs, timestamps, service, version and malformed recognized events', () => {
    const cases: Array<Record<string, unknown>> = [
      makeRegistrationEvent({ eventId: 'not-a-uuid' }),
      makeRegistrationEvent({
        data: {
          userId: 'not-a-uuid',
          email: 'alice@example.com',
          registeredAt: '2026-12-21T12:00:00.000Z',
        },
      }),
      makeRegistrationEvent({ occurredAt: '2026-12-21T12:00:00' }),
      makeRegistrationEvent({ occurredAt: 'not-a-date' }),
      makeRegistrationEvent({
        data: {
          userId: TEST_EVENT_USER_ID,
          email: 'alice@example.com',
          registeredAt: '2026-12-21T12:00:00',
        },
      }),
      makeRegistrationEvent({ service: 'other-service' }),
      makeRegistrationEvent({ version: 2 }),
      makeRegistrationEvent({
        data: { userId: TEST_EVENT_USER_ID, registeredAt: '2026-12-21T12:00:00.000Z' },
      }),
      makeRegistrationEvent({
        data: {
          userId: TEST_EVENT_USER_ID,
          email: 'a'.repeat(255),
          registeredAt: '2026-12-21T12:00:00.000Z',
        },
      }),
      makeRegistrationEvent({ correlationId: '' }),
      makeRegistrationEvent({ correlationId: 'c'.repeat(129) }),
      makeRegistrationEvent({ data: 'not-an-object' }),
      makeEmailVerifiedEvent({
        data: {
          userId: TEST_EVENT_USER_ID,
          email: 'alice@example.com',
        },
      }),
    ];

    for (const event of cases) {
      expect(parseAuthEventMessage(eventBody(event))).toEqual({
        kind: 'invalid',
        reasonCode: 'INVALID_EVENT',
      });
    }
  });

  it('routes malformed JSON to INVALID_JSON', () => {
    expect(parseAuthEventMessage(Buffer.from('{"eventId": ', 'utf8'))).toEqual({
      kind: 'invalid',
      reasonCode: 'INVALID_JSON',
    });
  });

  it('ignores only well-formed version-1 unsupported Auth events', () => {
    const passwordReset = makeRegistrationEvent({
      eventType: 'auth.user.password_reset',
      data: {
        userId: TEST_EVENT_USER_ID,
        email: 'alice@example.com',
        resetAt: '2026-12-21T12:20:00.000Z',
      },
    });
    const result = parseAuthEventMessage(eventBody(passwordReset));
    expect(result).toEqual({
      kind: 'ignored',
      eventId: passwordReset.eventId,
      eventType: 'auth.user.password_reset',
    });

    const malformedUnsupported = [
      { ...passwordReset, eventId: 'not-a-uuid' },
      { ...passwordReset, occurredAt: 'not-a-date' },
      { ...passwordReset, service: 'other-service' },
      { ...passwordReset, version: 2 },
      { ...passwordReset, data: [] },
    ];
    for (const event of malformedUnsupported) {
      expect(parseAuthEventMessage(eventBody(event))).toEqual({
        kind: 'invalid',
        reasonCode: 'INVALID_EVENT',
      });
    }
  });
});

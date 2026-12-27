import { randomUUID } from 'node:crypto';

export const TEST_EVENT_USER_ID = '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b';

export function makeEnvelope(
  eventType: string,
  data: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    eventId: randomUUID(),
    eventType,
    occurredAt: '2026-12-21T12:00:00.000Z',
    service: 'auth-service',
    version: 1,
    data,
    ...overrides,
  };
}

export function makeRegistrationEvent(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return makeEnvelope(
    'auth.user.registered',
    {
      userId: TEST_EVENT_USER_ID,
      email: 'alice@example.com',
      registeredAt: '2026-12-21T12:00:00.000Z',
    },
    overrides,
  );
}

export function makeEmailVerifiedEvent(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return makeEnvelope(
    'auth.user.email_verified',
    {
      userId: TEST_EVENT_USER_ID,
      email: 'alice@example.com',
      verifiedAt: '2026-12-21T12:05:00.000Z',
    },
    overrides,
  );
}

export function eventBody(event: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify(event), 'utf8');
}

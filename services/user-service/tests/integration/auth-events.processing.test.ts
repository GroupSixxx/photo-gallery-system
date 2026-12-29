import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { authUserProjectionRepository } from '../../src/repositories/auth-user-projection.repository';
import {
  AuthEventsService,
  authEventsService,
} from '../../src/services/auth-events.service';
import {
  eventBody,
  makeEmailVerifiedEvent,
  makeEnvelope,
  makeRegistrationEvent,
  TEST_EVENT_USER_ID,
} from '../helpers/auth-events';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe('Auth event transactional processing (integration)', () => {
  useIntegrationLifecycle();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies registration to the Auth projection and dedup ledger without creating profile rows', async () => {
    const event = makeRegistrationEvent();

    const decision = await authEventsService.ingestEvent(eventBody(event), 0, 5);

    expect(decision).toEqual({ action: 'ack', status: 'applied' });
    const projection = await prisma.authUserProjection.findUnique({
      where: { userId: TEST_EVENT_USER_ID },
    });
    expect(projection).toMatchObject({
      userId: TEST_EVENT_USER_ID,
      email: 'alice@example.com',
      emailVerified: false,
      emailVerifiedAt: null,
    });
    expect(projection?.registeredAt?.toISOString()).toBe('2026-12-21T12:00:00.000Z');

    const ledger = await prisma.processedAuthEvent.findUnique({
      where: { eventId: event.eventId as string },
    });
    expect(ledger).toMatchObject({
      eventId: event.eventId,
      eventType: 'auth.user.registered',
      eventVersion: 1,
      userId: TEST_EVENT_USER_ID,
    });

    expect(await prisma.profile.count()).toBe(0);
    expect(await prisma.userPreference.count()).toBe(0);
  });

  it('deduplicates redelivered events by processed_auth_events.event_id', async () => {
    const event = makeRegistrationEvent();

    expect(await authEventsService.ingestEvent(eventBody(event), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(await authEventsService.ingestEvent(eventBody(event), 0, 5)).toEqual({
      action: 'ack',
      status: 'duplicate',
    });

    expect(await prisma.processedAuthEvent.count()).toBe(1);
    expect(await prisma.authUserProjection.count()).toBe(1);
    expect(await prisma.profile.count()).toBe(0);
    expect(await prisma.userPreference.count()).toBe(0);
  });

  it('applies concurrent duplicate deliveries only once', async () => {
    const event = makeRegistrationEvent();

    const decisions = await Promise.all([
      authEventsService.ingestEvent(eventBody(event), 0, 5),
      authEventsService.ingestEvent(eventBody(event), 0, 5),
    ]);

    expect(decisions.map((decision) => decision.action)).toEqual(['ack', 'ack']);
    expect(
      decisions
        .map((decision) => (decision.action === 'ack' ? decision.status : decision.reasonCode))
        .sort(),
    ).toEqual(['applied', 'duplicate']);
    expect(await prisma.processedAuthEvent.count()).toBe(1);
    expect(await prisma.authUserProjection.count()).toBe(1);
  });

  it('preserves registration-before-verification, verification-before-registration and duplicate verification', async () => {
    const registeredAt = '2026-12-21T12:00:00.000Z';
    const verifiedAt = '2026-12-21T12:05:00.000Z';

    // Registration first, then verification.
    const registration = makeRegistrationEvent({ data: { userId: TEST_EVENT_USER_ID, email: 'alice@example.com', registeredAt } });
    const verification = makeEmailVerifiedEvent({ data: { userId: TEST_EVENT_USER_ID, email: 'alice@example.com', verifiedAt } });
    expect(await authEventsService.ingestEvent(eventBody(registration), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(await authEventsService.ingestEvent(eventBody(verification), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(await authEventsService.ingestEvent(eventBody(verification), 0, 5)).toEqual({
      action: 'ack',
      status: 'duplicate',
    });
    // A separately emitted semantic duplicate verification still leaves the
    // projection verified without changing registration data.
    const duplicateVerification = makeEmailVerifiedEvent({
      data: { userId: TEST_EVENT_USER_ID, email: 'alice@example.com', verifiedAt },
    });
    expect(await authEventsService.ingestEvent(eventBody(duplicateVerification), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(
      await prisma.authUserProjection.findUnique({ where: { userId: TEST_EVENT_USER_ID } }),
    ).toMatchObject({
      email: 'alice@example.com',
      emailVerified: true,
      emailVerifiedAt: new Date(verifiedAt),
      registeredAt: new Date(registeredAt),
    });

    // Verification first creates a shell; late registration fills registeredAt
    // without clearing the verified state.
    const otherUserId = randomUUID();
    const earlyVerification = makeEmailVerifiedEvent({
      data: { userId: otherUserId, email: 'bob@example.com', verifiedAt },
    });
    const lateRegistration = makeRegistrationEvent({
      data: { userId: otherUserId, email: 'bob@example.com', registeredAt },
    });
    expect(await authEventsService.ingestEvent(eventBody(earlyVerification), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(
      await prisma.authUserProjection.findUnique({ where: { userId: otherUserId } }),
    ).toMatchObject({
      emailVerified: true,
      emailVerifiedAt: new Date(verifiedAt),
      registeredAt: null,
    });
    expect(await authEventsService.ingestEvent(eventBody(lateRegistration), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(
      await prisma.authUserProjection.findUnique({ where: { userId: otherUserId } }),
    ).toMatchObject({
      email: 'bob@example.com',
      emailVerified: true,
      emailVerifiedAt: new Date(verifiedAt),
      registeredAt: new Date(registeredAt),
    });

    expect(await prisma.processedAuthEvent.count()).toBe(5);
    expect(await prisma.profile.count()).toBe(0);
    expect(await prisma.userPreference.count()).toBe(0);
  });

  it('rolls back the dedup ledger row when projection application fails', async () => {
    const service = new AuthEventsService({ log: silentLog });
    const event = makeRegistrationEvent();
    const failure = vi
      .spyOn(authUserProjectionRepository, 'upsertFromRegistration')
      .mockRejectedValueOnce(new Error('projection update failed'));

    expect(await service.ingestEvent(eventBody(event), 0, 5)).toEqual({
      action: 'retry',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
    expect(failure).toHaveBeenCalledTimes(1);
    expect(await prisma.processedAuthEvent.findUnique({ where: { eventId: event.eventId as string } })).toBeNull();
    expect(await prisma.authUserProjection.count()).toBe(0);

    // The same event can then be applied once the transient failure clears.
    expect(await service.ingestEvent(eventBody(event), 0, 5)).toEqual({
      action: 'ack',
      status: 'applied',
    });
    expect(await prisma.processedAuthEvent.count()).toBe(1);
    expect(await prisma.authUserProjection.count()).toBe(1);
  });

  it('does not mutate database state for malformed or unsupported events', async () => {
    const service = new AuthEventsService({ log: silentLog });

    expect(await service.ingestEvent(Buffer.from('{bad', 'utf8'), 0, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'INVALID_JSON',
    });
    const malformed = makeRegistrationEvent({
      data: { userId: 'not-a-uuid', email: 'alice@example.com', registeredAt: 'bad' },
    });
    expect(await service.ingestEvent(eventBody(malformed), 0, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'INVALID_EVENT',
    });
    const unsupported = makeEnvelope(
      'auth.user.password_reset',
      { userId: TEST_EVENT_USER_ID, email: 'alice@example.com' },
    );
    expect(await service.ingestEvent(eventBody(unsupported), 0, 5)).toEqual({
      action: 'ack',
      status: 'ignored',
    });

    expect(await prisma.processedAuthEvent.count()).toBe(0);
    expect(await prisma.authUserProjection.count()).toBe(0);
    expect(await prisma.profile.count()).toBe(0);
    expect(await prisma.userPreference.count()).toBe(0);
  });
});

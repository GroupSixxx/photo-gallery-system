import type { AuthUserProjection, ProcessedAuthEvent, Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  AuthEventsService,
  type ProcessedEventsRepository,
  type ProjectionRepository,
} from '../../src/services/auth-events.service';
import {
  isProcessedAuthEventDuplicateViolation,
  isUniqueConstraintViolation,
} from '../../src/utils/prisma-errors';
import {
  eventBody,
  makeEmailVerifiedEvent,
  makeRegistrationEvent,
  TEST_EVENT_USER_ID,
} from '../helpers/auth-events';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

const fakeTx = {} as Prisma.TransactionClient;

function p2002(meta: Record<string, unknown>): Error & { code: string; meta: Record<string, unknown> } {
  return Object.assign(new Error('Unique constraint failed'), {
    code: 'P2002',
    meta,
  });
}

function makeService(overrides: {
  record?: ReturnType<typeof vi.fn>;
  upsertFromRegistration?: ReturnType<typeof vi.fn>;
  markEmailVerified?: ReturnType<typeof vi.fn>;
  transact?: <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => Promise<T>;
} = {}) {
  const record =
    overrides.record ?? vi.fn().mockResolvedValue({ eventId: 'recorded' } as ProcessedAuthEvent);
  const upsertFromRegistration =
    overrides.upsertFromRegistration ??
    vi.fn().mockResolvedValue({ userId: TEST_EVENT_USER_ID } as AuthUserProjection);
  const markEmailVerified =
    overrides.markEmailVerified ??
    vi.fn().mockResolvedValue({ userId: TEST_EVENT_USER_ID } as AuthUserProjection);

  const service = new AuthEventsService({
    transact:
      overrides.transact ??
      (async (callback) => callback(fakeTx)),
    processedEvents: {
      record,
    } as unknown as ProcessedEventsRepository,
    projections: {
      upsertFromRegistration,
      markEmailVerified,
    } as unknown as ProjectionRepository,
    log: silentLog,
  });

  return { service, record, upsertFromRegistration, markEmailVerified };
}

describe('AuthEventsService', () => {
  it('applies registration transactionally with the same transaction client', async () => {
    const event = makeRegistrationEvent();
    const { service, record, upsertFromRegistration, markEmailVerified } = makeService();

    const decision = await service.ingestEvent(eventBody(event), 0, 5);

    expect(decision).toEqual({ action: 'ack', status: 'applied' });
    expect(record).toHaveBeenCalledWith(
      {
        eventId: event.eventId,
        eventType: 'auth.user.registered',
        eventVersion: 1,
        userId: TEST_EVENT_USER_ID,
      },
      fakeTx,
    );
    expect(upsertFromRegistration).toHaveBeenCalledWith(
      {
        userId: TEST_EVENT_USER_ID,
        email: 'alice@example.com',
        registeredAt: new Date('2026-12-21T12:00:00.000Z'),
      },
      fakeTx,
    );
    expect(markEmailVerified).not.toHaveBeenCalled();
  });

  it('applies email verification transactionally', async () => {
    const event = makeEmailVerifiedEvent();
    const { service, record, upsertFromRegistration, markEmailVerified } = makeService();

    const decision = await service.ingestEvent(eventBody(event), 0, 5);

    expect(decision).toEqual({ action: 'ack', status: 'applied' });
    expect(record).toHaveBeenCalledWith(
      {
        eventId: event.eventId,
        eventType: 'auth.user.email_verified',
        eventVersion: 1,
        userId: TEST_EVENT_USER_ID,
      },
      fakeTx,
    );
    expect(markEmailVerified).toHaveBeenCalledWith(
      {
        userId: TEST_EVENT_USER_ID,
        email: 'alice@example.com',
        verifiedAt: new Date('2026-12-21T12:05:00.000Z'),
      },
      fakeTx,
    );
    expect(upsertFromRegistration).not.toHaveBeenCalled();
  });

  it('acknowledges a duplicate processed_auth_events.event_id constraint without side effects', async () => {
    const duplicate = p2002({ modelName: 'ProcessedAuthEvent', target: ['event_id'] });
    const { service, upsertFromRegistration, markEmailVerified } = makeService({
      record: vi.fn().mockRejectedValue(duplicate),
    });

    const decision = await service.ingestEvent(eventBody(makeRegistrationEvent()), 0, 5);

    expect(decision).toEqual({ action: 'ack', status: 'duplicate' });
    expect(upsertFromRegistration).not.toHaveBeenCalled();
    expect(markEmailVerified).not.toHaveBeenCalled();
    expect(isUniqueConstraintViolation(duplicate)).toBe(true);
    expect(isProcessedAuthEventDuplicateViolation(duplicate)).toBe(true);
  });

  it('does not treat unrelated P2002 constraint failures as duplicates', async () => {
    const unrelated = p2002({ modelName: 'ProcessedAuthEvent', target: ['user_id'] });
    expect(isUniqueConstraintViolation(unrelated)).toBe(true);
    expect(isProcessedAuthEventDuplicateViolation(unrelated)).toBe(false);
    expect(
      isProcessedAuthEventDuplicateViolation(
        p2002({ modelName: 'OtherModel', target: ['event_id'] }),
      ),
    ).toBe(false);
    // Missing model metadata must not be treated as a scoped duplicate.
    expect(isProcessedAuthEventDuplicateViolation(p2002({ target: ['event_id'] }))).toBe(false);
    expect(isProcessedAuthEventDuplicateViolation(p2002({}))).toBe(false);
    expect(isProcessedAuthEventDuplicateViolation(new Error('not prisma'))).toBe(false);

    const { service } = makeService({
      record: vi.fn().mockRejectedValue(unrelated),
    });

    expect(await service.ingestEvent(eventBody(makeRegistrationEvent()), 0, 5)).toEqual({
      action: 'retry',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
    expect(await service.ingestEvent(eventBody(makeRegistrationEvent()), 5, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
  });

  it('retries database failures up to maxRetries then dead-letters', async () => {
    const failure = new Error('database unavailable');
    const { service } = makeService({
      record: vi.fn().mockRejectedValue(failure),
    });

    expect(await service.ingestEvent(eventBody(makeRegistrationEvent()), 0, 5)).toEqual({
      action: 'retry',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
    expect(await service.ingestEvent(eventBody(makeRegistrationEvent()), 4, 5)).toEqual({
      action: 'retry',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
    expect(await service.ingestEvent(eventBody(makeRegistrationEvent()), 5, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'PROJECTION_DB_ERROR',
    });
  });

  it('dead-letters malformed JSON and malformed events without touching the database', async () => {
    const { service, record } = makeService();

    expect(await service.ingestEvent(Buffer.from('{bad', 'utf8'), 0, 5)).toEqual({
      action: 'dlq',
      reasonCode: 'INVALID_JSON',
    });
    expect(
      await service.ingestEvent(
        eventBody(makeRegistrationEvent({ data: { userId: TEST_EVENT_USER_ID } })),
        0,
        5,
      ),
    ).toEqual({ action: 'dlq', reasonCode: 'INVALID_EVENT' });
    expect(record).not.toHaveBeenCalled();
  });

  it('acknowledges and logs valid unsupported Auth events without side effects', async () => {
    const { service, record } = makeService();
    const event = makeRegistrationEvent({
      eventType: 'auth.user.password_reset',
      data: {
        userId: TEST_EVENT_USER_ID,
        email: 'alice@example.com',
        resetAt: '2026-12-21T12:20:00.000Z',
      },
    });

    const decision = await service.ingestEvent(eventBody(event), 0, 5);

    expect(decision).toEqual({ action: 'ack', status: 'ignored' });
    expect(record).not.toHaveBeenCalled();
    expect(silentLog.info).toHaveBeenCalledWith('Ignoring unsupported Auth event', {
      eventId: event.eventId,
      eventType: 'auth.user.password_reset',
    });
  });
});

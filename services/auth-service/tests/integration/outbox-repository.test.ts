import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { enqueueAuthEvent } from '../../src/events/outbox';
import { outboxRepository } from '../../src/events/outbox-repository';
import { AUTH_EVENT_TYPES } from '../../src/events/types';
import { prisma } from '../../src/lib/prisma';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

const EMAIL = 'outbox-repo@example.com';

function payload(userId: string, at: Date): Prisma.InputJsonValue {
  return {
    userId,
    email: EMAIL,
    registeredAt: at.toISOString(),
  };
}

async function insertPending(overrides: {
  occurredAt?: Date;
  nextAttemptAt?: Date;
  sequenceOrder?: number;
} = {}): Promise<string> {
  const occurredAt = overrides.occurredAt ?? new Date();
  const eventId = randomUUID();
  await prisma.authOutboxEvent.create({
    data: {
      eventId,
      eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
      eventVersion: 1,
      occurredAt,
      payload: payload(randomUUID(), occurredAt),
      status: 'PENDING',
      nextAttemptAt: overrides.nextAttemptAt ?? occurredAt,
    },
  });
  return eventId;
}

describe('transactional outbox repository (PostgreSQL integration)', () => {
  useIntegrationLifecycle();

  it('writes business state and outbox event atomically and rolls both back on failure', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const eventId = randomUUID();

    await expect(
      prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: EMAIL, passwordHash: 'hash' },
        });
        await enqueueAuthEvent(tx, {
          eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
          occurredAt: now,
          eventId,
          payload: {
            userId: user.id,
            email: EMAIL,
            registeredAt: now.toISOString(),
          },
        });
        // Duplicate primary key on the outbox row must roll back the user too.
        await enqueueAuthEvent(tx, {
          eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
          occurredAt: now,
          eventId,
          payload: {
            userId: user.id,
            email: EMAIL,
            registeredAt: now.toISOString(),
          },
        });
      }),
    ).rejects.toThrow();

    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.authOutboxEvent.count()).toBe(0);

    const committedEventId = randomUUID();
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: EMAIL, passwordHash: 'hash' },
      });
      await enqueueAuthEvent(tx, {
        eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
        occurredAt: now,
        eventId: committedEventId,
        payload: {
          userId: user.id,
          email: EMAIL,
          registeredAt: now.toISOString(),
        },
      });
    });

    const stored = await prisma.authOutboxEvent.findUniqueOrThrow({
      where: { eventId: committedEventId },
    });
    expect(stored).toMatchObject({
      eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
      eventVersion: 1,
      status: 'PENDING',
      attemptCount: 0,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
      lastError: null,
      publishedAt: null,
    });
    expect(stored.occurredAt).toEqual(now);
    expect(stored.nextAttemptAt).toEqual(now);
    expect(stored.payload).toMatchObject({
      email: EMAIL,
      registeredAt: now.toISOString(),
    });
  });

  it('claims due pending rows and expired leases in sequence order, skipping future and active leases', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const first = await insertPending({ occurredAt: new Date(now.getTime() - 3_000) });
    const second = await insertPending({ occurredAt: new Date(now.getTime() - 2_000) });
    const future = await insertPending({
      occurredAt: new Date(now.getTime() + 60_000),
      nextAttemptAt: new Date(now.getTime() + 60_000),
    });
    const expiredLease = randomUUID();
    await prisma.authOutboxEvent.create({
      data: {
        eventId: expiredLease,
        eventType: AUTH_EVENT_TYPES.EMAIL_VERIFIED,
        eventVersion: 1,
        occurredAt: new Date(now.getTime() - 1_000),
        payload: {
          userId: randomUUID(),
          email: EMAIL,
          verifiedAt: new Date(now.getTime() - 1_000).toISOString(),
        },
        status: 'PROCESSING',
        lockedBy: 'stale-worker',
        lockToken: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        lockedUntil: new Date(now.getTime() - 100),
      },
    });
    const activeLease = randomUUID();
    await prisma.authOutboxEvent.create({
      data: {
        eventId: activeLease,
        eventType: AUTH_EVENT_TYPES.PASSWORD_RESET,
        eventVersion: 1,
        occurredAt: new Date(now.getTime() - 500),
        payload: {
          userId: randomUUID(),
          email: EMAIL,
          resetAt: new Date(now.getTime() - 500).toISOString(),
        },
        status: 'PROCESSING',
        lockedBy: 'other-worker',
        lockToken: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        lockedUntil: new Date(now.getTime() + 30_000),
      },
    });

    const claimed = await outboxRepository.claimBatch({
      workerId: 'worker-a',
      batchSize: 10,
      leaseMs: 30_000,
      now,
    });

    expect(claimed.map((row) => row.eventId)).toEqual([first, second, expiredLease]);
    expect(claimed.map((row) => row.sequence)).toEqual(
      [...claimed.map((row) => row.sequence)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    for (const row of claimed) {
      expect(row.status).toBe('PROCESSING');
      expect(row.lockedBy).toBe('worker-a');
      expect(row.lockToken).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(row.lockedUntil).toEqual(new Date(now.getTime() + 30_000));
      expect(row.attemptCount).toBe(0);
    }
    expect(claimed.map((row) => row.eventId)).not.toContain(future);
    expect(claimed.map((row) => row.eventId)).not.toContain(activeLease);

    // A second claim immediately after finds nothing claimable.
    const secondClaim = await outboxRepository.claimBatch({
      workerId: 'worker-b',
      batchSize: 10,
      leaseMs: 30_000,
      now,
    });
    expect(secondClaim).toEqual([]);
  });

  it('never double-claims rows under concurrent SKIP LOCKED claims and honors batch size', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push(await insertPending({ occurredAt: new Date(now.getTime() - 5_000 + index) }));
    }

    const [left, right] = await Promise.all([
      outboxRepository.claimBatch({
        workerId: 'worker-left',
        batchSize: 3,
        leaseMs: 30_000,
        now,
      }),
      outboxRepository.claimBatch({
        workerId: 'worker-right',
        batchSize: 3,
        leaseMs: 30_000,
        now,
      }),
    ]);

    const claimedIds = [...left, ...right].map((row) => row.eventId);
    expect(new Set(claimedIds).size).toBe(claimedIds.length);
    expect(claimedIds.sort()).toEqual([...ids].sort());
    expect(left.length).toBeLessThanOrEqual(3);
    expect(right.length).toBeLessThanOrEqual(3);
  });

  it('fences updates with lock_token and clears lock fields after publish/retry/fail', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const eventId = await insertPending({ occurredAt: new Date(now.getTime() - 1_000) });
    const [claimed] = await outboxRepository.claimBatch({
      workerId: 'worker-a',
      batchSize: 1,
      leaseMs: 30_000,
      now,
    });
    expect(claimed).toBeDefined();
    const token = claimed!.lockToken!;
    const oldToken = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

    // Stale token cannot change state.
    expect(
      await outboxRepository.markPublished({ eventId, lockToken: oldToken, now }),
    ).toBe(false);
    expect(
      await outboxRepository.markRetry({
        eventId,
        lockToken: oldToken,
        nextAttemptAt: now,
        error: 'stale',
      }),
    ).toBe(false);
    expect(
      await outboxRepository.markFailed({ eventId, lockToken: oldToken, error: 'stale' }),
    ).toBe(false);
    expect(await outboxRepository.releaseClaim({ eventId, lockToken: oldToken })).toBe(false);

    // Retry increments attempts, returns to PENDING and clears the lease.
    const retryAt = new Date(now.getTime() + 5_000);
    expect(
      await outboxRepository.markRetry({
        eventId,
        lockToken: token,
        nextAttemptAt: retryAt,
        error: 'PUBLISH_FAILED: broker closed',
      }),
    ).toBe(true);
    let row = await prisma.authOutboxEvent.findUniqueOrThrow({ where: { eventId } });
    expect(row).toMatchObject({
      status: 'PENDING',
      attemptCount: 1,
      nextAttemptAt: retryAt,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
      lastError: 'PUBLISH_FAILED: broker closed',
    });
    // Not due yet.
    expect(
      await outboxRepository.claimBatch({
        workerId: 'worker-b',
        batchSize: 10,
        leaseMs: 30_000,
        now,
      }),
    ).toEqual([]);

    // Reclaim at retry time, then mark failed with fencing.
    const [reclaimed] = await outboxRepository.claimBatch({
      workerId: 'worker-b',
      batchSize: 10,
      leaseMs: 30_000,
      now: retryAt,
    });
    expect(reclaimed?.eventId).toBe(eventId);
    expect(reclaimed?.lockToken).not.toBe(token);
    expect(
      await outboxRepository.markFailed({
        eventId,
        lockToken: reclaimed!.lockToken!,
        error: 'PUBLISH_FAILED: exhausted',
      }),
    ).toBe(true);
    row = await prisma.authOutboxEvent.findUniqueOrThrow({ where: { eventId } });
    expect(row).toMatchObject({
      status: 'FAILED',
      attemptCount: 2,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
      lastError: 'PUBLISH_FAILED: exhausted',
      publishedAt: null,
    });

    // FAILED rows are retained and never claimed again.
    expect(
      await outboxRepository.claimBatch({
        workerId: 'worker-c',
        batchSize: 10,
        leaseMs: 30_000,
        now: new Date(retryAt.getTime() + 86_400_000),
      }),
    ).toEqual([]);
  });

  it('marks PUBLISHED only with the current token and clears lease fields', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const eventId = await insertPending({ occurredAt: new Date(now.getTime() - 1_000) });
    const [claimed] = await outboxRepository.claimBatch({
      workerId: 'worker-a',
      batchSize: 1,
      leaseMs: 30_000,
      now,
    });

    // Simulate lease expiry and a second worker reclaiming the row.
    const later = new Date(now.getTime() + 31_000);
    const [reclaimed] = await outboxRepository.claimBatch({
      workerId: 'worker-b',
      batchSize: 1,
      leaseMs: 30_000,
      now: later,
    });
    expect(reclaimed?.eventId).toBe(eventId);
    expect(reclaimed?.lockToken).not.toBe(claimed?.lockToken);

    expect(
      await outboxRepository.markPublished({
        eventId,
        lockToken: claimed!.lockToken!,
        now: later,
      }),
    ).toBe(false);

    const publishedAt = new Date(later.getTime() + 250);
    expect(
      await outboxRepository.markPublished({
        eventId,
        lockToken: reclaimed!.lockToken!,
        now: publishedAt,
      }),
    ).toBe(true);
    const row = await prisma.authOutboxEvent.findUniqueOrThrow({ where: { eventId } });
    expect(row).toMatchObject({
      status: 'PUBLISHED',
      publishedAt,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
      lastError: null,
    });
    // Published rows are never reclaimed.
    expect(
      await outboxRepository.claimBatch({
        workerId: 'worker-c',
        batchSize: 10,
        leaseMs: 30_000,
        now: new Date(publishedAt.getTime() + 86_400_000),
      }),
    ).toEqual([]);
  });

  it('releases claims without incrementing attempts and cleanup deletes only old PUBLISHED rows in batches', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z');
    const releaseId = await insertPending({ occurredAt: new Date(now.getTime() - 1_000) });
    const [claimed] = await outboxRepository.claimBatch({
      workerId: 'worker-a',
      batchSize: 1,
      leaseMs: 30_000,
      now,
    });
    expect(await outboxRepository.releaseClaim({ eventId: releaseId, lockToken: claimed!.lockToken! })).toBe(
      true,
    );
    const released = await prisma.authOutboxEvent.findUniqueOrThrow({
      where: { eventId: releaseId },
    });
    expect(released).toMatchObject({
      status: 'PENDING',
      attemptCount: 0,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
    });

    const oldPublishedIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const id = randomUUID();
      oldPublishedIds.push(id);
      await prisma.authOutboxEvent.create({
        data: {
          eventId: id,
          eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
          eventVersion: 1,
          occurredAt: new Date(now.getTime() - 30 * 86_400_000),
          payload: payload(randomUUID(), now),
          status: 'PUBLISHED',
          publishedAt: new Date(now.getTime() - (10 - index) * 86_400_000),
        },
      });
    }
    const recentPublishedId = randomUUID();
    await prisma.authOutboxEvent.create({
      data: {
        eventId: recentPublishedId,
        eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
        eventVersion: 1,
        occurredAt: now,
        payload: payload(randomUUID(), now),
        status: 'PUBLISHED',
        publishedAt: new Date(now.getTime() - 86_400_000),
      },
    });
    const oldFailedId = randomUUID();
    await prisma.authOutboxEvent.create({
      data: {
        eventId: oldFailedId,
        eventType: AUTH_EVENT_TYPES.USER_REGISTERED,
        eventVersion: 1,
        occurredAt: new Date(now.getTime() - 30 * 86_400_000),
        payload: payload(randomUUID(), now),
        status: 'FAILED',
        lastError: 'PUBLISH_FAILED: exhausted',
      },
    });

    const cutoff = new Date(now.getTime() - 7 * 86_400_000);
    expect(await outboxRepository.deletePublishedBefore(cutoff, 2)).toBe(2);
    expect(await outboxRepository.deletePublishedBefore(cutoff, 2)).toBe(1);
    expect(await outboxRepository.deletePublishedBefore(cutoff, 2)).toBe(0);

    const remaining = await prisma.authOutboxEvent.findMany({
      select: { eventId: true },
    });
    const remainingIds = remaining.map((row) => row.eventId);
    expect(remainingIds).toContain(releaseId);
    expect(remainingIds).toContain(recentPublishedId);
    expect(remainingIds).toContain(oldFailedId);
    for (const id of oldPublishedIds) {
      expect(remainingIds).not.toContain(id);
    }
  });
});

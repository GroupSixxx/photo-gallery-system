import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { shareRepository } from '../../src/repositories/share.repository';
import { SharingService } from '../../src/services/sharing.service';
import {
  TargetServiceClient,
  targetServiceClient,
} from '../../src/services/target.client';
import { TargetEventsService } from '../../src/services/target-events.service';
import { AppError } from '../../src/utils/errors';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';
import { TargetServicesStub } from '../helpers/target-stub';

useIntegrationLifecycle();

interface AdvisoryLockRow {
  pid: number;
  granted: boolean;
  classid: number | null;
  objid: number | null;
}

describe('PostgreSQL concurrency and advisory-lock serialization', () => {
  const stub = new TargetServicesStub();

  beforeAll(async () => {
    await stub.start();
  });

  beforeEach(() => {
    stub.reset();
    const stubClient = new TargetServiceClient({
      albumBaseUrl: stub.albumBaseUrl,
      albumTimeoutMs: 2_000,
      mediaBaseUrl: stub.mediaBaseUrl,
      mediaTimeoutMs: 2_000,
    });
    vi.spyOn(targetServiceClient, 'validateTarget').mockImplementation((input) =>
      stubClient.validateTarget(input),
    );
  });

  afterAll(async () => {
    await stub.stop();
  });

  it('serializes lowercase and uppercase UUIDs on the exact same advisory lock and enforces deletion tombstone', async () => {
    const albumIdLower = randomUUID().toLowerCase();
    const albumIdUpper = albumIdLower.toUpperCase();
    const ownerId = randomUUID().toLowerCase();
    const recipientId = randomUUID().toLowerCase();

    let lockAcquiredResolve!: () => void;
    const lockAcquired = new Promise<void>((r) => {
      lockAcquiredResolve = r;
    });

    let releaseLockResolve!: () => void;
    const releaseLock = new Promise<void>((r) => {
      releaseLockResolve = r;
    });

    let cleanupDecisionPromise: Promise<unknown> | null = null;
    const targetEventsService = new TargetEventsService();
    const sharingService = new SharingService();

    const holderTx = prisma.$transaction(
      async (tx) => {
        await shareRepository.lockResource('ALBUM', albumIdLower, tx);
        const pidRows = await tx.$queryRaw<Array<{ pid: number }>>(
          Prisma.sql`SELECT pg_backend_pid()::int AS pid`,
        );
        const holderPid = pidRows[0]?.pid ?? 0;

        await prisma.share.create({
          data: {
            id: randomUUID(),
            resourceType: 'ALBUM',
            resourceId: albumIdLower,
            ownerId,
            recipientUserId: recipientId,
            permission: 'VIEW',
            isPublic: false,
          },
        });

        lockAcquiredResolve();
        await releaseLock;
        return holderPid;
      },
      { isolationLevel: 'ReadCommitted' },
    );

    try {
      await lockAcquired;

      cleanupDecisionPromise = targetEventsService.ingestEvent(
        buildAlbumDeletedEventBuffer({ albumId: albumIdUpper, ownerId }),
        'ALBUM',
        0,
        5,
      );

      let contended: { holder: AdvisoryLockRow; waiter: AdvisoryLockRow } | null = null;
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        const rows = await prisma.$queryRaw<AdvisoryLockRow[]>(Prisma.sql`
          SELECT
            l.pid::int AS pid,
            l.granted AS granted,
            l.classid::int AS classid,
            l.objid::int AS objid
          FROM pg_locks l
          JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE l.locktype = 'advisory'
            AND a.datname = current_database()
        `);

        const grantedLock = rows.find((r) => r.granted);
        const waitingLock = rows.find((r) => !r.granted);
        if (
          grantedLock &&
          waitingLock &&
          grantedLock.classid === waitingLock.classid &&
          grantedLock.objid === waitingLock.objid
        ) {
          contended = { holder: grantedLock, waiter: waitingLock };
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }

      expect(contended).not.toBeNull();
    } finally {
      releaseLockResolve();
    }

    await holderTx;
    const cleanupDecision = await cleanupDecisionPromise;
    expect(cleanupDecision).toEqual({ action: 'ack', outcome: 'applied' });

    const remainingActive = await prisma.share.count({
      where: { resourceType: 'ALBUM', resourceId: albumIdLower, revokedAt: null },
    });
    expect(remainingActive).toBe(0);

    // Tombstone now rejects subsequent share creation with 404 ALBUM_NOT_FOUND
    stub.allowAlbum(albumIdLower, ownerId);
    await expect(
      sharingService.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumIdUpper,
          permission: 'VIEW',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 'token' },
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: 'ALBUM_NOT_FOUND' });
  });

  it('prevents duplicate active user shares under concurrent creation requests', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const service = new SharingService();
    const results = await Promise.allSettled([
      service.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'VIEW',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 't1' },
      ),
      service.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'EDIT',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 't2' },
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(AppError);
    expect(((rejected[0] as PromiseRejectedResult).reason as AppError).statusCode).toBe(409);

    expect(await prisma.share.count({ where: { revokedAt: null } })).toBe(1);
    expect(await prisma.sharingOutboxEvent.count()).toBe(1);
  });

  it('handles concurrent recreation of an expired user share safely with exact outbox and single replacement', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const expiredShareId = randomUUID();
    await prisma.share.create({
      data: {
        id: expiredShareId,
        resourceType: 'ALBUM',
        resourceId: albumId,
        ownerId,
        recipientUserId: recipientId,
        permission: 'VIEW',
        isPublic: false,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const service = new SharingService();
    const results = await Promise.allSettled([
      service.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'COMMENT',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 't1' },
      ),
      service.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'EDIT',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 't2' },
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(((rejected[0] as PromiseRejectedResult).reason as AppError).statusCode).toBe(409);

    expect(await prisma.share.count({ where: { revokedAt: null } })).toBe(1);
    expect(await prisma.share.count()).toBe(2);

    const outbox = await prisma.sharingOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(outbox.map((e) => e.eventType)).toEqual(['sharing.revoked', 'sharing.created']);
  });

  it('guarantees zero surviving active shares when createShare races directly against album.deleted ingestion', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const sharingService = new SharingService();
    const targetEventsService = new TargetEventsService();

    const [createResult, deleteResult] = await Promise.allSettled([
      sharingService.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'VIEW',
          isPublic: false,
          recipientUserId: recipientId,
        },
        { bearerToken: 't1' },
      ),
      targetEventsService.ingestEvent(
        buildAlbumDeletedEventBuffer({ albumId, ownerId }),
        'ALBUM',
        0,
        5,
      ),
    ]);

    expect(deleteResult.status).toBe('fulfilled');
    if (createResult.status === 'rejected') {
      expect((createResult.reason as AppError).code).toBe('ALBUM_NOT_FOUND');
    }

    expect(await prisma.share.count({ where: { revokedAt: null } })).toBe(0);
    if (createResult.status === 'fulfilled') {
      const outboxTypes = (
        await prisma.sharingOutboxEvent.findMany({ orderBy: { sequence: 'asc' } })
      ).map((e) => e.eventType);
      expect(outboxTypes).toEqual(['sharing.created', 'sharing.revoked']);
    }
  });

  it('maintains consistent state across concurrent updateShare and revokeShare', async () => {
    const ownerId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);
    const service = new SharingService();

    const created = await service.createShare(
      ownerId,
      {
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: true,
      },
      { bearerToken: 't1' },
    );

    const [updateResult, revokeResult] = await Promise.allSettled([
      service.updateShare(ownerId, created.id, { permission: 'EDIT' }),
      service.revokeShare(ownerId, created.id),
    ]);

    expect(revokeResult.status).toBe('fulfilled');
    if (updateResult.status === 'rejected') {
      expect((updateResult.reason as AppError).statusCode).toBe(409);
    }

    const finalShare = await prisma.share.findUniqueOrThrow({ where: { id: created.id } });
    expect(finalShare.revokedAt).not.toBeNull();
  });
});

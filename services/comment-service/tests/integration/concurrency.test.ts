import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { commentRepository } from '../../src/repositories/comment.repository';
import { CommentService } from '../../src/services/comment.service';
import { TargetEventsService } from '../../src/services/target-events.service';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { buildMediaDeletedEventBuffer } from '../helpers/target-events';

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for condition');
}

async function countBlockedAdvisoryLocksForTarget(
  targetType: 'ALBUM' | 'MEDIA',
  targetId: string,
): Promise<number> {
  const prefix = `${targetType}:`;
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT count(*)::int AS count
    FROM pg_locks
    WHERE locktype = 'advisory'
      AND NOT granted
      AND classid = ((hashtextextended(${prefix} || (${targetId}::uuid)::text, 0) >> 32) & x'ffffffff'::bigint)::oid
      AND objid = (hashtextextended(${prefix} || (${targetId}::uuid)::text, 0) & x'ffffffff'::bigint)::oid
  `;
  return rows[0]?.count ?? 0;
}

describe('Target advisory locking and READ COMMITTED concurrency (integration)', () => {
  useIntegrationLifecycle();

  it('canonicalizes lowercase/uppercase UUIDs so createComment and media.deleted contend on the same advisory lock', async () => {
    const ownerId = randomUUID();
    const lowercaseId = randomUUID().toLowerCase();
    const uppercaseId = lowercaseId.toUpperCase();

    const addAcquired = createDeferred();
    const releaseAdd = createDeferred();
    let createIsolation = '';
    let cleanupIsolation = '';

    const commentService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'MEDIA',
          targetId: lowercaseId,
          ownerId,
          status: 'READY',
        }),
      },
      transact: async (callback, options) =>
        prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<Array<{ iso: string }>>`
            SELECT current_setting('transaction_isolation') AS iso
          `;
          createIsolation = rows[0]?.iso ?? '';
          return callback(tx);
        }, options),
      comments: {
        ...commentRepository,
        lockTarget: async (targetType, targetId, client) => {
          await commentRepository.lockTarget(targetType, targetId, client);
          addAcquired.resolve();
          await releaseAdd.promise;
        },
      },
    });

    const eventsService = new TargetEventsService({
      transact: async (callback, options) =>
        prisma.$transaction(async (tx) => {
          const rows = await tx.$queryRaw<Array<{ iso: string }>>`
            SELECT current_setting('transaction_isolation') AS iso
          `;
          cleanupIsolation = rows[0]?.iso ?? '';
          return callback(tx);
        }, options),
    });

    let cleanupFinished = false;
    const addPromise = commentService.createComment({
      authorId: ownerId,
      bearerToken: 'token',
      targetType: 'MEDIA',
      targetId: lowercaseId,
      parentId: null,
      content: 'Concurrent comment',
    });

    let cleanupPromise!: ReturnType<TargetEventsService['ingestEvent']>;
    try {
      await addAcquired.promise;

      cleanupPromise = eventsService
        .ingestEvent(
          buildMediaDeletedEventBuffer({ mediaId: uppercaseId, ownerId }),
          'MEDIA',
          0,
          5,
        )
        .then((decision) => {
          cleanupFinished = true;
          return decision;
        });

      await waitForCondition(
        async () => (await countBlockedAdvisoryLocksForTarget('MEDIA', uppercaseId)) >= 1,
      );
      expect(cleanupFinished).toBe(false);
    } finally {
      releaseAdd.resolve();
    }

    const created = await addPromise;
    const decision = await cleanupPromise;

    expect(created.targetId).toBe(lowercaseId);
    expect(decision).toEqual({ action: 'ack', outcome: 'applied' });
    expect(createIsolation).toBe('read committed');
    expect(cleanupIsolation).toBe('read committed');

    // Cleanup ran after add released its lock and soft-deleted the newly created comment
    const activeCount = await prisma.comment.count({
      where: { targetType: 'MEDIA', targetId: lowercaseId, deletedAt: null },
    });
    expect(activeCount).toBe(0);

    // Subsequent add is rejected by the persisted deletion tombstone
    const plainService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'MEDIA',
          targetId: lowercaseId,
          ownerId,
          status: 'READY',
        }),
      },
    });
    await expect(
      plainService.createComment({
        authorId: ownerId,
        bearerToken: 'token',
        targetType: 'MEDIA',
        targetId: lowercaseId,
        parentId: null,
        content: 'Too late',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('rejects concurrent createComment when uppercase cleanup holds the lock first and commits tombstone', async () => {
    const ownerId = randomUUID();
    const lowercaseId = randomUUID().toLowerCase();
    const uppercaseId = lowercaseId.toUpperCase();

    const cleanupAcquired = createDeferred();
    const releaseCleanup = createDeferred();

    const eventsService = new TargetEventsService({
      comments: {
        lockTarget: async (targetType, targetId, client) => {
          await commentRepository.lockTarget(targetType, targetId, client);
          cleanupAcquired.resolve();
          await releaseCleanup.promise;
        },
        softDeleteAllForTarget: commentRepository.softDeleteAllForTarget,
      },
    });

    const commentService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'MEDIA',
          targetId: lowercaseId,
          ownerId,
          status: 'READY',
        }),
      },
    });

    const cleanupPromise = eventsService.ingestEvent(
      buildMediaDeletedEventBuffer({ mediaId: uppercaseId, ownerId }),
      'MEDIA',
      0,
      5,
    );

    let addPromise!: ReturnType<CommentService['createComment']>;
    let addSettled = false;

    try {
      await cleanupAcquired.promise;

      addPromise = commentService
        .createComment({
          authorId: ownerId,
          bearerToken: 'token',
          targetType: 'MEDIA',
          targetId: lowercaseId,
          parentId: null,
          content: 'Blocked behind deletion',
        })
        .finally(() => {
          addSettled = true;
        });

      await waitForCondition(
        async () => (await countBlockedAdvisoryLocksForTarget('MEDIA', lowercaseId)) >= 1,
      );
      expect(addSettled).toBe(false);
    } finally {
      releaseCleanup.resolve();
    }

    expect(await cleanupPromise).toEqual({ action: 'ack', outcome: 'applied' });
    await expect(addPromise).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
  });

  it('serializes parent deleteComment against concurrent child reply createComment so no orphan survives', async () => {
    const authorId = randomUUID();
    const albumId = randomUUID();

    const service = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'ALBUM',
          targetId: albumId,
          ownerId: authorId,
        }),
      },
    });

    const parent = await service.createComment({
      authorId,
      bearerToken: 'token',
      targetType: 'ALBUM',
      targetId: albumId,
      parentId: null,
      content: 'Parent comment',
    });

    const deleteAcquired = createDeferred();
    const releaseDelete = createDeferred();

    const deletingService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'ALBUM',
          targetId: albumId,
          ownerId: authorId,
        }),
      },
      comments: {
        ...commentRepository,
        lockTarget: async (
          targetType: 'ALBUM' | 'MEDIA',
          targetId: string,
          client?: Prisma.TransactionClient,
        ) => {
          await commentRepository.lockTarget(targetType, targetId, client);
          deleteAcquired.resolve();
          await releaseDelete.promise;
        },
      },
    });

    const deletePromise = deletingService.deleteComment({
      commentId: parent.commentId,
      callerId: authorId,
      bearerToken: 'token',
    });

    let replyPromise!: ReturnType<CommentService['createComment']>;
    try {
      await deleteAcquired.promise;

      replyPromise = service.createComment({
        authorId,
        bearerToken: 'token',
        targetType: 'ALBUM',
        targetId: albumId,
        parentId: parent.commentId,
        content: 'Concurrent reply',
      });

      await waitForCondition(
        async () => (await countBlockedAdvisoryLocksForTarget('ALBUM', albumId)) >= 1,
      );
    } finally {
      releaseDelete.resolve();
    }

    await deletePromise;
    await expect(replyPromise).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

    const activeCount = await prisma.comment.count({
      where: { targetType: 'ALBUM', targetId: albumId, deletedAt: null },
    });
    expect(activeCount).toBe(0);
  });
});

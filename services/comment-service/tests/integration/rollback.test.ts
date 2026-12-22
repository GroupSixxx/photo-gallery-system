import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { commentRepository } from '../../src/repositories/comment.repository';
import { CommentService } from '../../src/services/comment.service';
import { TargetEventsService } from '../../src/services/target-events.service';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';

describe('Transactional rollback guarantees (integration)', () => {
  useIntegrationLifecycle();

  it('rolls back comment create, update, and soft-delete if outbox enqueue fails', async () => {
    const authorId = randomUUID();
    const albumId = randomUUID();

    const failingOutboxService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'ALBUM',
          targetId: albumId,
          ownerId: authorId,
        }),
      },
      outbox: {
        enqueue: async () => {
          throw new Error('forced outbox failure');
        },
      },
    });

    // 1. Create rollback
    await expect(
      failingOutboxService.createComment({
        authorId,
        bearerToken: 'token',
        targetType: 'ALBUM',
        targetId: albumId,
        parentId: null,
        content: 'Should roll back',
      }),
    ).rejects.toThrow('forced outbox failure');

    expect(await prisma.comment.count()).toBe(0);
    expect(await prisma.commentOutboxEvent.count()).toBe(0);

    // Seed a valid comment using the real service
    const validService = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'ALBUM',
          targetId: albumId,
          ownerId: authorId,
        }),
      },
    });
    const created = await validService.createComment({
      authorId,
      bearerToken: 'token',
      targetType: 'ALBUM',
      targetId: albumId,
      parentId: null,
      content: 'Original text',
    });

    // 2. Update rollback
    await expect(
      failingOutboxService.updateComment({
        commentId: created.commentId,
        callerId: authorId,
        bearerToken: 'token',
        content: 'Changed text',
      }),
    ).rejects.toThrow('forced outbox failure');

    const afterUpdateRollback = await prisma.comment.findUniqueOrThrow({
      where: { id: created.commentId },
    });
    expect(afterUpdateRollback.content).toBe('Original text');

    // 3. Delete rollback
    await expect(
      failingOutboxService.deleteComment({
        commentId: created.commentId,
        callerId: authorId,
        bearerToken: 'token',
      }),
    ).rejects.toThrow('forced outbox failure');

    const afterDeleteRollback = await prisma.comment.findUniqueOrThrow({
      where: { id: created.commentId },
    });
    expect(afterDeleteRollback.deletedAt).toBeNull();
    expect(await prisma.commentOutboxEvent.count()).toBe(1);
  });

  it('rolls back processed_target_events if target cleanup fails so redelivery succeeds', async () => {
    const albumId = randomUUID();
    const authorId = randomUUID();
    await prisma.comment.create({
      data: {
        id: randomUUID(),
        authorId,
        targetType: 'ALBUM',
        targetId: albumId,
        content: 'Keep until cleanup commits',
      },
    });

    const failingEventsService = new TargetEventsService({
      comments: {
        lockTarget: commentRepository.lockTarget,
        softDeleteAllForTarget: async () => {
          throw new Error('simulated cleanup failure');
        },
      },
    });

    const eventBuf = buildAlbumDeletedEventBuffer({ albumId, ownerId: authorId });
    expect(await failingEventsService.ingestEvent(eventBuf, 'ALBUM', 0, 5)).toEqual({
      action: 'retry',
      reasonCode: 'TARGET_CLEANUP_DB_ERROR',
    });

    expect(await prisma.processedTargetEvent.count()).toBe(0);
    expect(
      await prisma.comment.count({ where: { targetId: albumId, deletedAt: null } }),
    ).toBe(1);

    const healthyEventsService = new TargetEventsService();
    expect(await healthyEventsService.ingestEvent(eventBuf, 'ALBUM', 1, 5)).toEqual({
      action: 'ack',
      outcome: 'applied',
    });
    expect(
      await prisma.comment.count({ where: { targetId: albumId, deletedAt: null } }),
    ).toBe(0);
  });
});

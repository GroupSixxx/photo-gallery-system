import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { CommentService, type TransactionRunner } from '../../src/services/comment.service';
import { TargetEventsService } from '../../src/services/target-events.service';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';

describe('Explicit READ COMMITTED transaction isolation', () => {
  it('passes isolationLevel ReadCommitted for createComment, updateComment, and deleteComment', async () => {
    const recordedOptions: Array<{ isolationLevel?: Prisma.TransactionIsolationLevel } | undefined> = [];
    const commentId = randomUUID();
    const authorId = randomUUID();
    const targetId = randomUUID();
    const now = new Date('2026-12-22T12:00:00.000Z');

    const storedRow = {
      id: commentId,
      authorId,
      targetType: 'ALBUM' as const,
      targetId,
      parentId: null,
      content: 'Original comment',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    const transact: TransactionRunner = async (callback, options) => {
      recordedOptions.push(options);
      return callback({} as Prisma.TransactionClient);
    };

    const service = new CommentService({
      transact,
      targetClient: {
        validateTarget: vi.fn(async () => ({
          targetType: 'ALBUM' as const,
          targetId,
          ownerId: authorId,
        })),
      },
      comments: {
        lockTarget: vi.fn(async () => undefined),
        create: vi.fn(async () => storedRow),
        findActiveById: vi.fn(async () => storedRow),
        findActiveByIdForTarget: vi.fn(async () => storedRow),
        findActiveByIdForUpdate: vi.fn(async () => storedRow),
        listByTarget: vi.fn(async () => ({ items: [], total: 0 })),
        updateContent: vi.fn(async () => ({ ...storedRow, content: 'Updated' })),
        softDeleteSubtree: vi.fn(async () => [
          { id: commentId, authorId, targetType: 'ALBUM' as const, targetId },
        ]),
        softDeleteAllForTarget: vi.fn(async () => 0),
      },
      processedEvents: {
        record: vi.fn(async () => true),
        hasDeletionTombstone: vi.fn(async () => false),
      },
      outbox: {
        enqueue: vi.fn(async () => ({}) as never),
      },
    });

    await service.createComment({
      authorId,
      bearerToken: 'token',
      targetType: 'ALBUM',
      targetId,
      parentId: null,
      content: 'Original comment',
    });

    await service.updateComment({
      commentId,
      callerId: authorId,
      bearerToken: 'token',
      content: 'Updated',
    });

    await service.deleteComment({
      commentId,
      callerId: authorId,
      bearerToken: 'token',
    });

    expect(recordedOptions).toHaveLength(3);
    for (const option of recordedOptions) {
      expect(option?.isolationLevel).toBe('ReadCommitted');
    }
  });

  it('passes isolationLevel ReadCommitted for TargetEventsService cleanup', async () => {
    const recordedOptions: Array<{ isolationLevel?: Prisma.TransactionIsolationLevel } | undefined> = [];
    const transact: TransactionRunner = async (callback, options) => {
      recordedOptions.push(options);
      return callback({} as Prisma.TransactionClient);
    };

    const eventsService = new TargetEventsService({
      transact,
      comments: {
        lockTarget: vi.fn(async () => undefined),
        softDeleteAllForTarget: vi.fn(async () => 2),
      },
      processedEvents: {
        record: vi.fn(async () => true),
      },
    });

    const decision = await eventsService.ingestEvent(
      buildAlbumDeletedEventBuffer(),
      'ALBUM',
      0,
      5,
    );

    expect(decision).toEqual({ action: 'ack', outcome: 'applied' });
    expect(recordedOptions[0]?.isolationLevel).toBe('ReadCommitted');
  });
});

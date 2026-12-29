import { randomUUID } from 'node:crypto';
import type { Comment, CommentTargetType, Prisma } from '@prisma/client';
import {
  COMMENT_EVENT_TYPES,
  type CommentEventPayloadMap,
  type CommentEventType,
} from '../events/types';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { commentRepository } from '../repositories/comment.repository';
import { outboxEventRepository } from '../repositories/outbox.repository';
import { processedTargetEventRepository } from '../repositories/processed-target-event.repository';
import { Errors } from '../utils/errors';
import { buildPaginationMeta, type PaginationMeta } from '../utils/pagination';
import { config } from '../config';
import {
  commentPermissionClient,
  type CommentPermissionClient,
} from './sharing.client';
import {
  targetServiceClient,
  type TargetValidationClient,
} from './target.client';

export interface CommentDto {
  commentId: string;
  targetType: CommentTargetType;
  targetId: string;
  authorId: string;
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface CreateCommentServiceInput {
  authorId: string;
  bearerToken: string;
  shareToken?: string;
  shareAlbumId?: string;
  targetType: CommentTargetType;
  targetId: string;
  parentId: string | null;
  content: string;
  context?: EventContext;
}

export interface ListCommentsServiceInput {
  bearerToken: string;
  shareToken?: string;
  shareAlbumId?: string;
  targetType: CommentTargetType;
  targetId: string;
  parentId?: string;
  topLevelOnly: boolean;
  page: number;
  pageSize: number;
  sortBy: 'createdAt' | 'updatedAt';
  sortOrder: 'asc' | 'desc';
  requestId?: string;
}

export interface UpdateCommentServiceInput {
  commentId: string;
  callerId: string;
  bearerToken: string;
  shareToken?: string;
  shareAlbumId?: string;
  content: string;
  context?: EventContext;
}

export interface DeleteCommentServiceInput {
  commentId: string;
  callerId: string;
  bearerToken: string;
  shareToken?: string;
  shareAlbumId?: string;
  context?: EventContext;
}

export interface EventContext {
  correlationId?: string;
}

export type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    maxWait?: number;
    timeout?: number;
  },
) => Promise<T>;

type LogSink = Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

export interface CommentServiceDependencies {
  comments?: typeof commentRepository;
  outbox?: typeof outboxEventRepository;
  processedEvents?: typeof processedTargetEventRepository;
  targetClient?: TargetValidationClient;
  sharingClient?: CommentPermissionClient;
  transact?: TransactionRunner;
  clock?: () => Date;
  generateEventId?: () => string;
  log?: LogSink;
}

const defaultTransact: TransactionRunner = (callback, options) =>
  prisma.$transaction(callback, {
    isolationLevel: 'ReadCommitted',
    maxWait: 5_000,
    timeout: 10_000,
    ...options,
  });

function toCommentDto(comment: Comment): CommentDto {
  return {
    commentId: comment.id,
    targetType: comment.targetType,
    targetId: comment.targetId,
    authorId: comment.authorId,
    parentId: comment.parentId,
    content: comment.content,
    createdAt: comment.createdAt.toISOString(),
    updatedAt: comment.updatedAt.toISOString(),
  };
}

/**
 * Business logic, target authorization checks, and transactional outbox
 * persistence for comments and replies.
 *
 * Concurrency & consistency invariants:
 * - Outbound Album/Media REST validations ALWAYS execute before opening a DB
 *   transaction so external latency never holds PostgreSQL locks.
 * - Mutations acquire `lockTarget(targetType, targetId)` (canonicalized UUID
 *   advisory lock) under READ COMMITTED before checking deletion tombstones or
 *   writing rows, serializing writes against `album.deleted` / `media.deleted`
 *   event cleanup.
 * - Comment state changes and their `comment.*` outbox rows commit in the same
 *   PostgreSQL transaction.
 */
export class CommentService {
  private readonly comments: typeof commentRepository;
  private readonly outbox: typeof outboxEventRepository;
  private readonly processedEvents: typeof processedTargetEventRepository;
  private readonly targetClient: TargetValidationClient;
  private readonly sharingClient: CommentPermissionClient;
  private readonly hasCustomSharingClient: boolean;
  private readonly transact: TransactionRunner;
  private readonly clock: () => Date;
  private readonly generateEventId: () => string;
  private readonly log: LogSink;

  constructor(dependencies: CommentServiceDependencies = {}) {
    this.comments = dependencies.comments ?? commentRepository;
    this.outbox = dependencies.outbox ?? outboxEventRepository;
    this.processedEvents = dependencies.processedEvents ?? processedTargetEventRepository;
    this.targetClient = dependencies.targetClient ?? targetServiceClient;
    this.sharingClient = dependencies.sharingClient ?? commentPermissionClient;
    this.hasCustomSharingClient = dependencies.sharingClient !== undefined;
    this.transact = dependencies.transact ?? defaultTransact;
    this.clock = dependencies.clock ?? (() => new Date());
    this.generateEventId = dependencies.generateEventId ?? randomUUID;
    this.log = dependencies.log ?? logger;
  }

  async createComment(input: CreateCommentServiceInput): Promise<CommentDto> {
    const validatedTarget = await this.targetClient.validateTarget({
      targetType: input.targetType,
      targetId: input.targetId,
      bearerToken: input.bearerToken,
      shareToken: input.shareToken,
      shareAlbumId: input.shareAlbumId,
      requestId: input.context?.correlationId,
    });

    if (validatedTarget.targetType === 'MEDIA' && validatedTarget.status === 'FAILED') {
      throw Errors.conflict('Cannot comment on a media item whose processing failed.');
    }

    // D-07: Enforce COMMENT permission for non-owners when Sharing Service is active.
    if (
      validatedTarget.ownerId !== input.authorId &&
      (this.hasCustomSharingClient || config.SHARING_SERVICE_URL !== undefined)
    ) {
      const allowed = await this.sharingClient.canComment({
        targetType: input.targetType,
        targetId: input.targetId,
        bearerToken: input.bearerToken,
        shareToken: input.shareToken,
        shareAlbumId: input.shareAlbumId,
        requestId: input.context?.correlationId,
      });
      if (!allowed) {
        throw Errors.forbidden('You do not have permission to comment on this resource.');
      }
    }

    const created = await this.transact(
      async (tx) => {
        await this.comments.lockTarget(input.targetType, input.targetId, tx);

        if (
          await this.processedEvents.hasDeletionTombstone(
            input.targetType,
            input.targetId,
            tx,
          )
        ) {
          throw Errors.conflict(
            'Target resource has been deleted and cannot accept comments.',
          );
        }

        if (input.parentId !== null) {
          const parent = await this.comments.findActiveByIdForTarget(
            input.parentId,
            input.targetType,
            input.targetId,
            tx,
          );
          if (!parent) {
            throw Errors.notFound('Parent comment not found for this target.');
          }
        }

        const now = this.clock();
        const comment = await this.comments.create(
          {
            id: randomUUID(),
            authorId: input.authorId,
            targetType: input.targetType,
            targetId: input.targetId,
            parentId: input.parentId,
            content: input.content,
            createdAt: now,
            updatedAt: now,
          },
          tx,
        );

        await this.enqueueEvent(
          tx,
          COMMENT_EVENT_TYPES.CREATED,
          {
            commentId: comment.id,
            authorId: comment.authorId,
            targetType: comment.targetType,
            targetId: comment.targetId,
            targetOwnerId: validatedTarget.ownerId,
            createdAt: comment.createdAt.toISOString(),
          },
          comment.createdAt,
          input.context?.correlationId,
        );

        return comment;
      },
      { isolationLevel: 'ReadCommitted' },
    );

    this.log.debug('Comment created', {
      commentId: created.id,
      targetType: created.targetType,
      targetId: created.targetId,
      authorId: created.authorId,
    });
    return toCommentDto(created);
  }

  async listComments(input: ListCommentsServiceInput): Promise<PaginatedResult<CommentDto>> {
    await this.targetClient.validateTarget({
      targetType: input.targetType,
      targetId: input.targetId,
      bearerToken: input.bearerToken,
      shareToken: input.shareToken,
      shareAlbumId: input.shareAlbumId,
      requestId: input.requestId,
    });

    const skip = (input.page - 1) * input.pageSize;
    const { items, total } = await this.comments.listByTarget({
      targetType: input.targetType,
      targetId: input.targetId,
      parentId: input.parentId,
      topLevelOnly: input.topLevelOnly,
      skip,
      take: input.pageSize,
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
    });

    return {
      data: items.map(toCommentDto),
      meta: buildPaginationMeta(input.page, input.pageSize, total),
    };
  }

  async getComment(input: {
    commentId: string;
    bearerToken: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
  }): Promise<CommentDto> {
    const comment = await this.comments.findActiveById(input.commentId);
    if (!comment) {
      throw Errors.notFound('Comment not found.');
    }

    await this.targetClient.validateTarget({
      targetType: comment.targetType,
      targetId: comment.targetId,
      bearerToken: input.bearerToken,
      shareToken: input.shareToken,
      shareAlbumId: input.shareAlbumId,
      requestId: input.requestId,
    });

    return toCommentDto(comment);
  }

  async updateComment(input: UpdateCommentServiceInput): Promise<CommentDto> {
    const existing = await this.comments.findActiveById(input.commentId);
    if (!existing) {
      throw Errors.notFound('Comment not found.');
    }

    const validatedTarget = await this.targetClient.validateTarget({
      targetType: existing.targetType,
      targetId: existing.targetId,
      bearerToken: input.bearerToken,
      shareToken: input.shareToken,
      shareAlbumId: input.shareAlbumId,
      requestId: input.context?.correlationId,
    });

    if (validatedTarget.targetType === 'MEDIA' && validatedTarget.status === 'FAILED') {
      throw Errors.conflict('Cannot update a comment on a media item whose processing failed.');
    }

    if (existing.authorId !== input.callerId) {
      throw Errors.forbidden('You do not have permission to modify this comment.');
    }

    const updated = await this.transact(
      async (tx) => {
        await this.comments.lockTarget(existing.targetType, existing.targetId, tx);

        if (
          await this.processedEvents.hasDeletionTombstone(
            existing.targetType,
            existing.targetId,
            tx,
          )
        ) {
          throw Errors.notFound('Comment not found.');
        }

        const locked = await this.comments.findActiveByIdForUpdate(input.commentId, tx);
        if (!locked) {
          throw Errors.notFound('Comment not found.');
        }
        if (locked.authorId !== input.callerId) {
          throw Errors.forbidden('You do not have permission to modify this comment.');
        }

        if (locked.content === input.content) {
          return locked;
        }

        const now = this.clock();
        const saved = await this.comments.updateContent(locked.id, input.content, now, tx);

        await this.enqueueEvent(
          tx,
          COMMENT_EVENT_TYPES.UPDATED,
          {
            commentId: saved.id,
            authorId: saved.authorId,
            targetType: saved.targetType,
            targetId: saved.targetId,
            updatedAt: saved.updatedAt.toISOString(),
          },
          saved.updatedAt,
          input.context?.correlationId,
        );

        return saved;
      },
      { isolationLevel: 'ReadCommitted' },
    );

    this.log.debug('Comment updated', {
      commentId: updated.id,
      authorId: input.callerId,
    });
    return toCommentDto(updated);
  }

  async deleteComment(input: DeleteCommentServiceInput): Promise<void> {
    const existing = await this.comments.findActiveById(input.commentId);
    if (!existing) {
      throw Errors.notFound('Comment not found.');
    }

    await this.targetClient.validateTarget({
      targetType: existing.targetType,
      targetId: existing.targetId,
      bearerToken: input.bearerToken,
      shareToken: input.shareToken,
      shareAlbumId: input.shareAlbumId,
      requestId: input.context?.correlationId,
    });

    if (existing.authorId !== input.callerId) {
      throw Errors.forbidden('You do not have permission to delete this comment.');
    }

    await this.transact(
      async (tx) => {
        await this.comments.lockTarget(existing.targetType, existing.targetId, tx);

        if (
          await this.processedEvents.hasDeletionTombstone(
            existing.targetType,
            existing.targetId,
            tx,
          )
        ) {
          throw Errors.notFound('Comment not found.');
        }

        const locked = await this.comments.findActiveByIdForUpdate(input.commentId, tx);
        if (!locked) {
          throw Errors.notFound('Comment not found.');
        }
        if (locked.authorId !== input.callerId) {
          throw Errors.forbidden('You do not have permission to delete this comment.');
        }

        const deletedAt = this.clock();
        const deletedRows = await this.comments.softDeleteSubtree(
          locked.id,
          locked.targetType,
          locked.targetId,
          deletedAt,
          tx,
        );
        if (deletedRows.length === 0) {
          throw Errors.notFound('Comment not found.');
        }

        for (const row of deletedRows) {
          await this.enqueueEvent(
            tx,
            COMMENT_EVENT_TYPES.DELETED,
            {
              commentId: row.id,
              authorId: row.authorId,
              targetType: row.targetType,
              targetId: row.targetId,
              deletedAt: deletedAt.toISOString(),
            },
            deletedAt,
            input.context?.correlationId,
          );
        }
      },
      { isolationLevel: 'ReadCommitted' },
    );

    this.log.debug('Comment deleted', {
      commentId: input.commentId,
      authorId: input.callerId,
    });
  }

  private async enqueueEvent<TType extends CommentEventType>(
    tx: Prisma.TransactionClient,
    eventType: TType,
    payload: CommentEventPayloadMap[TType],
    occurredAt: Date,
    correlationId?: string,
  ): Promise<void> {
    await this.outbox.enqueue(
      {
        eventId: this.generateEventId(),
        eventType,
        occurredAt,
        correlationId,
        payload: payload as unknown as Prisma.InputJsonValue,
      },
      tx,
    );
  }
}

export const commentService = new CommentService();

import { Prisma, type Comment, type CommentTargetType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface CreateCommentInput {
  id: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  parentId: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListCommentsOptions {
  targetType: CommentTargetType;
  targetId: string;
  parentId?: string;
  topLevelOnly: boolean;
  skip: number;
  take: number;
  sortBy: 'createdAt' | 'updatedAt';
  sortOrder: 'asc' | 'desc';
}

export interface SoftDeletedCommentRow {
  id: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
}

const activeCommentFilter = {
  deletedAt: null,
} as const;

export const commentRepository = {
  /**
   * Serialize mutations for one `(targetType, targetId)` pair using a
   * transaction-scoped PostgreSQL advisory lock. Casting `targetId` through
   * `uuid` and back to `text` canonicalizes case before hashing so callers
   * supplying lowercase/uppercase variants always contend on the same lock.
   */
  async lockTarget(
    targetType: CommentTargetType,
    targetId: string,
    client: DbClient = prisma,
  ): Promise<void> {
    const prefix = `${targetType}:`;
    await client.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${prefix} || (${targetId}::uuid)::text, 0)
      )
    `);
  },

  async create(input: CreateCommentInput, client: DbClient = prisma): Promise<Comment> {
    return client.comment.create({
      data: {
        id: input.id,
        authorId: input.authorId,
        targetType: input.targetType,
        targetId: input.targetId,
        parentId: input.parentId,
        content: input.content,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      },
    });
  },

  async findActiveById(id: string, client: DbClient = prisma): Promise<Comment | null> {
    return client.comment.findFirst({
      where: { id, ...activeCommentFilter },
    });
  },

  async findActiveByIdForTarget(
    id: string,
    targetType: CommentTargetType,
    targetId: string,
    client: DbClient = prisma,
  ): Promise<Comment | null> {
    return client.comment.findFirst({
      where: { id, targetType, targetId, ...activeCommentFilter },
    });
  },

  /** Lock an active comment row inside the caller's database transaction. */
  async findActiveByIdForUpdate(
    id: string,
    client: DbClient = prisma,
  ): Promise<Comment | null> {
    const rows = await client.$queryRaw<Comment[]>(Prisma.sql`
      SELECT
        id,
        author_id AS "authorId",
        target_type AS "targetType",
        target_id AS "targetId",
        parent_id AS "parentId",
        content,
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM comments
      WHERE id = ${id}::uuid
        AND deleted_at IS NULL
      FOR UPDATE
    `);
    return rows[0] ?? null;
  },

  async listByTarget(
    options: ListCommentsOptions,
    client: DbClient = prisma,
  ): Promise<{ items: Comment[]; total: number }> {
    const where: Prisma.CommentWhereInput = {
      targetType: options.targetType,
      targetId: options.targetId,
      ...activeCommentFilter,
      ...(options.topLevelOnly ? { parentId: null } : {}),
      ...(options.parentId !== undefined ? { parentId: options.parentId } : {}),
    };

    // Deterministic tiebreaker prevents shifting pagination items on equal timestamps.
    const orderBy: Prisma.CommentOrderByWithRelationInput[] = [
      { [options.sortBy]: options.sortOrder },
      { id: 'asc' },
    ];

    const [items, total] = await Promise.all([
      client.comment.findMany({
        where,
        orderBy,
        skip: options.skip,
        take: options.take,
      }),
      client.comment.count({ where }),
    ]);

    return { items, total };
  },

  async updateContent(
    id: string,
    content: string,
    updatedAt: Date,
    client: DbClient = prisma,
  ): Promise<Comment> {
    return client.comment.update({
      where: { id },
      data: { content, updatedAt },
    });
  },

  /**
   * Soft-delete an active comment and any active nested replies on the same
   * target in one recursive statement. Callers must already hold
   * `lockTarget(targetType, targetId)` so no concurrent reply can be inserted
   * while collecting descendants.
   */
  async softDeleteSubtree(
    rootId: string,
    targetType: CommentTargetType,
    targetId: string,
    deletedAt: Date,
    client: DbClient = prisma,
  ): Promise<SoftDeletedCommentRow[]> {
    return client.$queryRaw<SoftDeletedCommentRow[]>(Prisma.sql`
      WITH RECURSIVE subtree AS (
        SELECT id, created_at
        FROM comments
        WHERE id = ${rootId}::uuid
          AND target_type = ${targetType}::"CommentTargetType"
          AND target_id = ${targetId}::uuid
          AND deleted_at IS NULL
        UNION ALL
        SELECT child.id, child.created_at
        FROM comments child
        INNER JOIN subtree parent ON child.parent_id = parent.id
        WHERE child.deleted_at IS NULL
      ),
      updated AS (
        UPDATE comments AS target
        SET deleted_at = ${deletedAt},
            updated_at = ${deletedAt}
        FROM subtree
        WHERE target.id = subtree.id
          AND target.deleted_at IS NULL
        RETURNING
          target.id,
          target.author_id AS "authorId",
          target.target_type AS "targetType",
          target.target_id AS "targetId",
          target.created_at AS "createdAt"
      )
      SELECT id, "authorId", "targetType", "targetId"
      FROM updated
      ORDER BY "createdAt" ASC, id ASC
    `);
  },

  /**
   * Soft-delete all active comments for a deleted album or media item.
   * Callers must hold `lockTarget(targetType, targetId)`.
   */
  async softDeleteAllForTarget(
    targetType: CommentTargetType,
    targetId: string,
    deletedAt: Date,
    client: DbClient = prisma,
  ): Promise<number> {
    const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      UPDATE comments
      SET deleted_at = ${deletedAt},
          updated_at = ${deletedAt}
      WHERE target_type = ${targetType}::"CommentTargetType"
        AND target_id = ${targetId}::uuid
        AND deleted_at IS NULL
      RETURNING id
    `);
    return rows.length;
  },
};

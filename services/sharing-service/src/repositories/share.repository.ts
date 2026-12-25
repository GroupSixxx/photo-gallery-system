import {
  Prisma,
  type Share,
  type ShareGrantSource,
  type SharePermission,
  type ShareResourceType,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface CreateShareInput {
  id: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  recipientUserId: string | null;
  recipientEmail: string | null;
  permission: SharePermission;
  isPublic: boolean;
  tokenHash: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ShareStatusFilter = 'active' | 'expired' | 'revoked' | 'all';

export interface ListSharesFilterOptions {
  resourceType?: ShareResourceType;
  resourceId?: string;
  status: ShareStatusFilter;
  now: Date;
  skip: number;
  take: number;
  sortBy: 'createdAt' | 'updatedAt';
  sortOrder: 'asc' | 'desc';
}

export interface RecordAccessAuditInput {
  id: string;
  shareId: string | null;
  resourceType: ShareResourceType;
  resourceId: string;
  actorUserId: string | null;
  grantedBy: ShareGrantSource | null;
  allowed: boolean;
  permissionGranted: SharePermission | null;
  requiredPermission: SharePermission;
  createdAt: Date;
}

function buildStatusWhere(status: ShareStatusFilter, now: Date): Prisma.ShareWhereInput {
  switch (status) {
    case 'active':
      return {
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      };
    case 'expired':
      return {
        revokedAt: null,
        expiresAt: { lte: now },
      };
    case 'revoked':
      return {
        revokedAt: { not: null },
      };
    case 'all':
      return {};
  }
}

export const shareRepository = {
  /**
   * Serialize mutations on one `(resourceType, resourceId)` pair using a
   * transaction-scoped PostgreSQL advisory lock. Casting `resourceId` through
   * `uuid` and back to `text` canonicalizes UUID letter case prior to hashing.
   */
  async lockResource(
    resourceType: ShareResourceType,
    resourceId: string,
    client: DbClient = prisma,
  ): Promise<void> {
    const prefix = `${resourceType}:`;
    await client.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${prefix} || (${resourceId}::uuid)::text, 0)
      )
    `);
  },

  async create(input: CreateShareInput, client: DbClient = prisma): Promise<Share> {
    return client.share.create({
      data: {
        id: input.id,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        ownerId: input.ownerId,
        recipientUserId: input.recipientUserId,
        recipientEmail: input.recipientEmail,
        permission: input.permission,
        isPublic: input.isPublic,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      },
    });
  },

  async findById(id: string, client: DbClient = prisma): Promise<Share | null> {
    return client.share.findUnique({ where: { id } });
  },

  async findByIdForUpdate(id: string, client: DbClient = prisma): Promise<Share | null> {
    const rows = await client.$queryRaw<Share[]>(Prisma.sql`
      SELECT
        id,
        resource_type AS "resourceType",
        resource_id AS "resourceId",
        owner_id AS "ownerId",
        recipient_user_id AS "recipientUserId",
        recipient_email AS "recipientEmail",
        permission,
        is_public AS "isPublic",
        token_hash AS "tokenHash",
        expires_at AS "expiresAt",
        revoked_at AS "revokedAt",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM shares
      WHERE id = ${id}::uuid
      FOR UPDATE
    `);
    return rows[0] ?? null;
  },

  async findByTokenHash(tokenHash: string, client: DbClient = prisma): Promise<Share | null> {
    return client.share.findFirst({
      where: { isPublic: true, tokenHash },
    });
  },

  async findActiveUserGrant(
    resourceType: ShareResourceType,
    resourceId: string,
    recipientUserId: string,
    now: Date,
    client: DbClient = prisma,
  ): Promise<Share | null> {
    return client.share.findFirst({
      where: {
        resourceType,
        resourceId,
        recipientUserId,
        isPublic: false,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  },

  async findNonRevokedUserGrant(
    resourceType: ShareResourceType,
    resourceId: string,
    recipientUserId: string,
    client: DbClient = prisma,
  ): Promise<Share | null> {
    return client.share.findFirst({
      where: {
        resourceType,
        resourceId,
        recipientUserId,
        isPublic: false,
        revokedAt: null,
      },
    });
  },

  async findActivePublicTokenGrant(
    resourceType: ShareResourceType,
    resourceId: string,
    tokenHash: string,
    now: Date,
    client: DbClient = prisma,
  ): Promise<Share | null> {
    return client.share.findFirst({
      where: {
        resourceType,
        resourceId,
        isPublic: true,
        tokenHash,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
  },

  async listOutgoing(
    ownerId: string,
    options: ListSharesFilterOptions,
    client: DbClient = prisma,
  ): Promise<{ items: Share[]; total: number }> {
    const where: Prisma.ShareWhereInput = {
      ownerId,
      ...(options.resourceType ? { resourceType: options.resourceType } : {}),
      ...(options.resourceId ? { resourceId: options.resourceId } : {}),
      ...buildStatusWhere(options.status, options.now),
    };

    const orderBy: Prisma.ShareOrderByWithRelationInput[] = [
      { [options.sortBy]: options.sortOrder },
      { id: 'asc' },
    ];

    const [items, total] = await Promise.all([
      client.share.findMany({ where, orderBy, skip: options.skip, take: options.take }),
      client.share.count({ where }),
    ]);

    return { items, total };
  },

  async listIncoming(
    recipientUserId: string,
    options: ListSharesFilterOptions,
    client: DbClient = prisma,
  ): Promise<{ items: Share[]; total: number }> {
    const where: Prisma.ShareWhereInput = {
      recipientUserId,
      isPublic: false,
      ...(options.resourceType ? { resourceType: options.resourceType } : {}),
      ...(options.resourceId ? { resourceId: options.resourceId } : {}),
      ...buildStatusWhere(options.status, options.now),
    };

    const orderBy: Prisma.ShareOrderByWithRelationInput[] = [
      { [options.sortBy]: options.sortOrder },
      { id: 'asc' },
    ];

    const [items, total] = await Promise.all([
      client.share.findMany({ where, orderBy, skip: options.skip, take: options.take }),
      client.share.count({ where }),
    ]);

    return { items, total };
  },

  async updateGrant(
    id: string,
    data: { permission?: SharePermission; expiresAt?: Date | null; updatedAt: Date },
    client: DbClient = prisma,
  ): Promise<Share> {
    return client.share.update({
      where: { id },
      data,
    });
  },

  async revoke(id: string, revokedAt: Date, client: DbClient = prisma): Promise<Share> {
    return client.share.update({
      where: { id },
      data: { revokedAt, updatedAt: revokedAt },
    });
  },

  async revokeAllForResource(
    resourceType: ShareResourceType,
    resourceId: string,
    revokedAt: Date,
    client: DbClient = prisma,
  ): Promise<string[]> {
    const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      UPDATE shares
      SET revoked_at = ${revokedAt},
          updated_at = ${revokedAt}
      WHERE resource_type = ${resourceType}::"ShareResourceType"
        AND resource_id = ${resourceId}::uuid
        AND revoked_at IS NULL
      RETURNING id
    `);
    return rows.map((row) => row.id);
  },

  async recordAccessAudit(
    input: RecordAccessAuditInput,
    client: DbClient = prisma,
  ): Promise<void> {
    await client.shareAccessAudit.create({
      data: {
        id: input.id,
        shareId: input.shareId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        actorUserId: input.actorUserId,
        grantedBy: input.grantedBy,
        allowed: input.allowed,
        permissionGranted: input.permissionGranted,
        requiredPermission: input.requiredPermission,
        createdAt: input.createdAt,
      },
    });
  },
};

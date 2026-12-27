import { Prisma, type Album, type AlbumPurpose } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export type AlbumSortField = 'createdAt' | 'updatedAt' | 'title';
export type SortOrder = 'asc' | 'desc';

export interface CreateAlbumInput {
  id: string;
  ownerId: string;
  title: string;
  description: string | null;
  purpose: AlbumPurpose;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateAlbumInput {
  title?: string;
  description?: string | null;
  purpose?: AlbumPurpose;
  updatedAt: Date;
}

export interface ListAlbumsInput {
  ownerId: string;
  purpose?: AlbumPurpose;
  skip: number;
  take: number;
  sortBy: AlbumSortField;
  sortOrder: SortOrder;
}

function orderByFor(
  sortBy: AlbumSortField,
  sortOrder: SortOrder,
): Prisma.AlbumOrderByWithRelationInput[] {
  const orderBy: Prisma.AlbumOrderByWithRelationInput[] = [];
  switch (sortBy) {
    case 'title':
      orderBy.push({ title: sortOrder });
      break;
    case 'updatedAt':
      orderBy.push({ updatedAt: sortOrder });
      break;
    case 'createdAt':
    default:
      orderBy.push({ createdAt: sortOrder });
      break;
  }
  // Deterministic tiebreaker for identical primary sort values.
  orderBy.push({ id: 'asc' });
  return orderBy;
}

export const albumRepository = {
  async findActiveById(albumId: string, client: DbClient = prisma): Promise<Album | null> {
    return client.album.findFirst({
      where: { id: albumId, deletedAt: null },
    });
  },

  /**
   * Lock the active parent album row for the duration of the transaction.
   * Membership, ordering, deletion and media-cleanup mutations all serialize
   * through this row lock so positions and outbox events stay consistent.
   */
  async findActiveByIdForUpdate(
    albumId: string,
    client: DbClient = prisma,
  ): Promise<Album | null> {
    const rows = await client.$queryRaw<Album[]>(Prisma.sql`
      SELECT
        id,
        owner_id AS "ownerId",
        title,
        description,
        purpose,
        created_at AS "createdAt",
        updated_at AS "updatedAt",
        deleted_at AS "deletedAt"
      FROM albums
      WHERE id = ${albumId}::uuid
        AND deleted_at IS NULL
      FOR UPDATE
    `);
    return rows[0] ?? null;
  },

  async create(input: CreateAlbumInput, client: DbClient = prisma): Promise<Album> {
    return client.album.create({
      data: {
        id: input.id,
        ownerId: input.ownerId,
        title: input.title,
        description: input.description,
        purpose: input.purpose,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      },
    });
  },

  async update(
    albumId: string,
    input: UpdateAlbumInput,
    client: DbClient = prisma,
  ): Promise<Album> {
    return client.album.update({
      where: { id: albumId },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
        updatedAt: input.updatedAt,
      },
    });
  },

  async softDelete(
    albumId: string,
    deletedAt: Date,
    client: DbClient = prisma,
  ): Promise<Album> {
    return client.album.update({
      where: { id: albumId },
      data: { deletedAt },
    });
  },

  async listByOwner(input: ListAlbumsInput): Promise<{ items: Album[]; total: number }> {
    const where: Prisma.AlbumWhereInput = {
      ownerId: input.ownerId,
      deletedAt: null,
      ...(input.purpose ? { purpose: input.purpose } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.album.findMany({
        where,
        orderBy: orderByFor(input.sortBy, input.sortOrder),
        skip: input.skip,
        take: input.take,
      }),
      prisma.album.count({ where }),
    ]);
    return { items, total };
  },
};

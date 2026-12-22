import { Prisma, type AlbumMedia } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface InsertAlbumMediaInput {
  albumId: string;
  mediaId: string;
  position: number;
  addedAt: Date;
}

export const albumMediaRepository = {
  async listByAlbum(
    albumId: string,
    pagination: { skip: number; take: number },
    client: DbClient = prisma,
  ): Promise<{ items: AlbumMedia[]; total: number }> {
    const where = { albumId };
    const [items, total] = await Promise.all([
      client.albumMedia.findMany({
        where,
        orderBy: [{ position: 'asc' }, { mediaId: 'asc' }],
        skip: pagination.skip,
        take: pagination.take,
      }),
      client.albumMedia.count({ where }),
    ]);
    return { items, total };
  },

  async findAllByAlbum(albumId: string, client: DbClient = prisma): Promise<AlbumMedia[]> {
    return client.albumMedia.findMany({
      where: { albumId },
      orderBy: [{ position: 'asc' }, { mediaId: 'asc' }],
    });
  },

  async findByAlbumAndMedia(
    albumId: string,
    mediaId: string,
    client: DbClient = prisma,
  ): Promise<AlbumMedia | null> {
    return client.albumMedia.findUnique({
      where: { albumId_mediaId: { albumId, mediaId } },
    });
  },

  async insert(input: InsertAlbumMediaInput, client: DbClient = prisma): Promise<AlbumMedia> {
    return client.albumMedia.create({
      data: {
        albumId: input.albumId,
        mediaId: input.mediaId,
        position: input.position,
        addedAt: input.addedAt,
      },
    });
  },

  async nextPosition(albumId: string, client: DbClient = prisma): Promise<number> {
    const latest = await client.albumMedia.findFirst({
      where: { albumId },
      orderBy: { position: 'desc' },
      select: { position: true },
    });
    return latest ? latest.position + 1 : 0;
  },

  async removeMembership(
    albumId: string,
    mediaId: string,
    client: DbClient = prisma,
  ): Promise<number> {
    const deleted = await client.albumMedia.deleteMany({
      where: { albumId, mediaId },
    });
    return deleted.count;
  },

  async removeAllForAlbum(albumId: string, client: DbClient = prisma): Promise<number> {
    const deleted = await client.albumMedia.deleteMany({ where: { albumId } });
    return deleted.count;
  },

  async removeAllForMedia(mediaId: string, client: DbClient = prisma): Promise<number> {
    const deleted = await client.albumMedia.deleteMany({ where: { mediaId } });
    return deleted.count;
  },

  /**
   * Lock every album that currently contains the given media id and return
   * their ids. Rows are locked in deterministic id order to avoid deadlocks
   * between concurrent cleanup transactions and album-scoped mutations.
   */
  async lockAlbumsContainingMedia(
    mediaId: string,
    client: DbClient = prisma,
  ): Promise<string[]> {
    const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM albums
      WHERE id IN (
        SELECT album_id FROM album_media WHERE media_id = ${mediaId}::uuid
      )
      ORDER BY id ASC
      FOR UPDATE
    `);
    return rows.map((row) => row.id);
  },

  /**
   * Replace positions for an album with the supplied authoritative order.
   * Positions are first moved to disjoint negative temporary values so the
   * unique `(album_id, position)` constraint is never violated mid-update.
   */
  async replacePositions(
    albumId: string,
    orderedMediaIds: string[],
    client: DbClient = prisma,
  ): Promise<void> {
    await client.$executeRaw(Prisma.sql`
      UPDATE album_media
      SET position = -(position + 1)
      WHERE album_id = ${albumId}::uuid
    `);

    for (let index = 0; index < orderedMediaIds.length; index += 1) {
      const mediaId = orderedMediaIds[index]!;
      await client.albumMedia.update({
        where: { albumId_mediaId: { albumId, mediaId } },
        data: { position: index },
      });
    }
  },
};

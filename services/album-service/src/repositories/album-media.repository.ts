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

  /**
   * Serialize all membership mutations for one media id with a
   * transaction-scoped PostgreSQL advisory lock. The 64-bit key is derived
   * deterministically from the UUID text; a hash collision only serializes two
   * unrelated media ids and cannot compromise per-media tombstone checks.
   * Must be acquired before album row locks.
   */
  async lockMedia(mediaId: string, client: DbClient = prisma): Promise<void> {
    // pg_advisory_xact_lock returns PostgreSQL `void`, which Prisma cannot
    // deserialize via $queryRaw; $executeRaw waits for the lock without
    // decoding a result column.
    await client.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${mediaId}::text, 0))
    `);
  },

  /**
   * Delete every membership row for the given media id and return the albums
   * whose memberships were actually removed. Callers must already hold the
   * per-media advisory lock and the parent album row locks before calling.
   */
  async removeAllForMedia(
    mediaId: string,
    client: DbClient = prisma,
  ): Promise<string[]> {
    const rows = await client.$queryRaw<Array<{ albumId: string }>>(Prisma.sql`
      DELETE FROM album_media
      WHERE media_id = ${mediaId}::uuid
      RETURNING album_id AS "albumId"
    `);
    return [...new Set(rows.map((row) => row.albumId))];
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
   * Defensive fallback for locking additional affected album rows in ascending
   * id order if a DELETE ... RETURNING reports an album not present in the
   * pre-delete snapshot.
   */
  async lockAlbumsByIds(
    albumIds: string[],
    client: DbClient = prisma,
  ): Promise<string[]> {
    if (albumIds.length === 0) {
      return [];
    }
    const rows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id
      FROM albums
      WHERE id IN (${Prisma.join(albumIds.map((id) => Prisma.sql`${id}::uuid`))})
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

import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { AlbumService } from '../../src/services/album.service';
import type { MediaValidationClient } from '../../src/services/media.client';
import { TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('Transactional outbox rollback behavior (integration)', () => {
  useIntegrationLifecycle();

  const mediaClient: MediaValidationClient = {
    async getMediaItem({ mediaId }) {
      return { mediaId, ownerId: TEST_USER_ID, status: 'READY' };
    },
  };

  const workingService = new AlbumService({ mediaClient });

  function failingService(): AlbumService {
    return new AlbumService({
      mediaClient,
      outbox: {
        async enqueue() {
          throw new Error('outbox insert failed');
        },
      },
    });
  }

  let albumId: string;

  beforeEach(async () => {
    const album = await workingService.createAlbum(TEST_USER_ID, { title: 'Seed' });
    albumId = album.albumId;
  });

  it('rolls back album creation when the outbox insert fails', async () => {
    const before = await prisma.album.count();
    await expect(
      failingService().createAlbum(TEST_USER_ID, { title: 'Will Roll Back' }),
    ).rejects.toThrow('outbox insert failed');

    expect(await prisma.album.count()).toBe(before);
    expect(
      await prisma.album.count({ where: { title: 'Will Roll Back' } }),
    ).toBe(0);
  });

  it('rolls back album metadata update when the outbox insert fails', async () => {
    await expect(
      failingService().updateAlbum(albumId, TEST_USER_ID, { title: 'Changed' }),
    ).rejects.toThrow('outbox insert failed');

    const row = await prisma.album.findUniqueOrThrow({ where: { id: albumId } });
    expect(row.title).toBe('Seed');
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.updated' } }),
    ).toBe(0);
  });

  it('rolls back membership insertion when the outbox insert fails', async () => {
    const mediaId = randomUUID();
    await expect(
      failingService().addAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      }),
    ).rejects.toThrow('outbox insert failed');

    expect(await prisma.albumMedia.count({ where: { albumId } })).toBe(0);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.media_added' } }),
    ).toBe(0);
  });

  it('rolls back membership removal and position compaction when the outbox insert fails', async () => {
    const mediaIds = [randomUUID(), randomUUID(), randomUUID()];
    for (const mediaId of mediaIds) {
      await workingService.addAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      });
    }

    await expect(
      failingService().removeAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        mediaId: mediaIds[1]!,
      }),
    ).rejects.toThrow('outbox insert failed');

    const membership = await prisma.albumMedia.findMany({
      where: { albumId },
      orderBy: { position: 'asc' },
    });
    expect(membership.map((entry) => [entry.mediaId, entry.position])).toEqual([
      [mediaIds[0], 0],
      [mediaIds[1], 1],
      [mediaIds[2], 2],
    ]);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.media_removed' } }),
    ).toBe(0);
  });

  it('rolls back ordering replacement when the outbox insert fails', async () => {
    const mediaIds = [randomUUID(), randomUUID(), randomUUID()];
    for (const mediaId of mediaIds) {
      await workingService.addAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        mediaId,
        bearerToken: 'token',
      });
    }

    await expect(
      failingService().reorderAlbumMedia({
        albumId,
        callerId: TEST_USER_ID,
        orderedMediaIds: [mediaIds[2]!, mediaIds[1]!, mediaIds[0]!],
      }),
    ).rejects.toThrow('outbox insert failed');

    const membership = await prisma.albumMedia.findMany({
      where: { albumId },
      orderBy: { position: 'asc' },
    });
    expect(membership.map((entry) => [entry.mediaId, entry.position])).toEqual([
      [mediaIds[0], 0],
      [mediaIds[1], 1],
      [mediaIds[2], 2],
    ]);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.media_reordered' } }),
    ).toBe(0);
  });

  it('rolls back soft delete and membership removal when the outbox insert fails', async () => {
    const mediaId = randomUUID();
    await workingService.addAlbumMedia({
      albumId,
      callerId: TEST_USER_ID,
      mediaId,
      bearerToken: 'token',
    });

    await expect(
      failingService().deleteAlbum(albumId, TEST_USER_ID),
    ).rejects.toThrow('outbox insert failed');

    const album = await prisma.album.findUniqueOrThrow({ where: { id: albumId } });
    expect(album.deletedAt).toBeNull();
    expect(await prisma.albumMedia.count({ where: { albumId } })).toBe(1);
    expect(
      await prisma.albumOutboxEvent.count({ where: { eventType: 'album.deleted' } }),
    ).toBe(0);
  });
});

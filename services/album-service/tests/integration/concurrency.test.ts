import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { bearer, signTestAccessToken, TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  mediaItemResponse,
  startMediaStub,
  writeJson,
  type MediaStub,
} from '../helpers/media-stub';

describe('Album membership concurrency (integration)', () => {
  useIntegrationLifecycle();

  let stub: MediaStub;
  let originalMediaUrl: string;
  const ownerAuth = bearer(signTestAccessToken({ sub: TEST_USER_ID }));

  beforeAll(async () => {
    stub = await startMediaStub(async (recorded, res) => {
      const match = /^\/api\/v1\/media-items\/([^/?]+)$/.exec(recorded.url);
      const mediaId = match ? decodeURIComponent(match[1]!) : randomUUID();
      writeJson(res, 200, mediaItemResponse({ mediaId, ownerId: TEST_USER_ID }));
    });
    originalMediaUrl = config.MEDIA_SERVICE_URL;
    config.MEDIA_SERVICE_URL = stub.url;
  });

  afterAll(async () => {
    config.MEDIA_SERVICE_URL = originalMediaUrl;
    await stub.close();
  });

  beforeEach(() => {
    stub.requests.length = 0;
  });

  it('serializes concurrent adds to the same album into unique contiguous positions', async () => {
    const created = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: 'Concurrent Album' });
    expect(created.status).toBe(201);
    const albumId = created.body.data.albumId as string;
    const mediaIds = Array.from({ length: 10 }, () => randomUUID());

    const responses = await Promise.all(
      mediaIds.map((mediaId) =>
        request(app)
          .post(`/api/v1/albums/${albumId}/media`)
          .set(ownerAuth)
          .send({ mediaId }),
      ),
    );

    for (const response of responses) {
      expect(response.status).toBe(201);
    }

    const membership = await prisma.albumMedia.findMany({
      where: { albumId },
      orderBy: { position: 'asc' },
    });
    expect(membership).toHaveLength(10);
    expect(membership.map((row) => row.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(new Set(membership.map((row) => row.mediaId))).toEqual(new Set(mediaIds));

    const addedEvents = await prisma.albumOutboxEvent.findMany({
      where: { eventType: 'album.media_added' },
    });
    expect(addedEvents).toHaveLength(10);
    const positions = addedEvents
      .map((event) => (event.payload as { position: number }).position)
      .sort((a, b) => a - b);
    expect(positions).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('serializes concurrent duplicate adds so exactly one succeeds and one event is emitted', async () => {
    const created = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: 'Duplicate Race' });
    const albumId = created.body.data.albumId as string;
    const mediaId = randomUUID();

    const responses = await Promise.all([
      request(app)
        .post(`/api/v1/albums/${albumId}/media`)
        .set(ownerAuth)
        .send({ mediaId }),
      request(app)
        .post(`/api/v1/albums/${albumId}/media`)
        .set(ownerAuth)
        .send({ mediaId }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await prisma.albumMedia.count({ where: { albumId } })).toBe(1);
    expect(
      await prisma.albumOutboxEvent.count({
        where: { eventType: 'album.media_added' },
      }),
    ).toBe(1);
  });

  it('serializes concurrent removals so only one succeeds and one event is emitted', async () => {
    const created = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: 'Removal Race' });
    const albumId = created.body.data.albumId as string;
    const mediaId = randomUUID();

    expect(
      (
        await request(app)
          .post(`/api/v1/albums/${albumId}/media`)
          .set(ownerAuth)
          .send({ mediaId })
      ).status,
    ).toBe(201);

    const responses = await Promise.all([
      request(app)
        .delete(`/api/v1/albums/${albumId}/media/${mediaId}`)
        .set(ownerAuth),
      request(app)
        .delete(`/api/v1/albums/${albumId}/media/${mediaId}`)
        .set(ownerAuth),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([204, 404]);
    expect(await prisma.albumMedia.count({ where: { albumId } })).toBe(0);
    expect(
      await prisma.albumOutboxEvent.count({
        where: { eventType: 'album.media_removed' },
      }),
    ).toBe(1);
  });
});

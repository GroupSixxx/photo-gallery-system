import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import {
  bearer,
  signTestAccessToken,
  TEST_OTHER_USER_ID,
  TEST_USER_ID,
} from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  mediaItemResponse,
  startMediaStub,
  writeJson,
  type MediaStub,
} from '../helpers/media-stub';

type OutboxRow = Awaited<ReturnType<typeof prisma.albumOutboxEvent.findFirstOrThrow>>;

interface StubMediaOverride {
  status?: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  ownerId?: string;
  notFound?: boolean;
  forbidden?: boolean;
  serverError?: boolean;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('Album REST API (integration)', () => {
  useIntegrationLifecycle();

  let stub: MediaStub;
  let sharingStub: MediaStub;
  let originalMediaUrl: string;
  let originalSharingUrl: string | undefined;
  let mediaOverrides: Map<string, StubMediaOverride>;
  let sharingPermissions: Map<string, 'VIEW' | 'COMMENT' | 'EDIT'>;
  const ownerToken = signTestAccessToken({ sub: TEST_USER_ID });
  const otherToken = signTestAccessToken({ sub: TEST_OTHER_USER_ID });
  const ownerAuth = bearer(ownerToken);
  const otherAuth = bearer(otherToken);
  const permissionRank = { VIEW: 1, COMMENT: 2, EDIT: 3 } as const;

  beforeAll(async () => {
    sharingStub = await startMediaStub(async (recorded, res) => {
      if (recorded.method !== 'POST' || recorded.url !== '/api/v1/sharing/access-checks') {
        writeJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found.' } });
        return;
      }
      const body = JSON.parse(recorded.body || '{}') as {
        resourceType?: string;
        resourceId?: string;
        requiredPermission?: keyof typeof permissionRank;
      };
      const granted =
        body.resourceType === 'ALBUM' && body.resourceId
          ? sharingPermissions.get(body.resourceId)
          : undefined;
      const required = body.requiredPermission ?? 'VIEW';
      const allowed = Boolean(granted && permissionRank[granted] >= permissionRank[required]);
      writeJson(res, 200, {
        data: { allowed, effectivePermission: allowed ? granted : null },
      });
    });
    originalSharingUrl = config.SHARING_SERVICE_URL;
    config.SHARING_SERVICE_URL = sharingStub.url;

    stub = await startMediaStub(async (recorded, res) => {
      const match = /^\/api\/v1\/media-items\/([^/?]+)$/.exec(recorded.url);
      if (!match) {
        writeJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found.' } });
        return;
      }
      const mediaId = decodeURIComponent(match[1]!);
      const override = mediaOverrides.get(mediaId) ?? {};
      if (override.serverError) {
        writeJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'down' } });
        return;
      }
      if (override.forbidden) {
        writeJson(res, 403, { error: { code: 'FORBIDDEN', message: 'Denied.' } });
        return;
      }
      if (override.notFound) {
        writeJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
        return;
      }
      writeJson(
        res,
        200,
        mediaItemResponse({
          mediaId,
          ownerId: override.ownerId ?? TEST_USER_ID,
          status: override.status ?? 'READY',
        }),
      );
    });
    originalMediaUrl = config.MEDIA_SERVICE_URL;
    config.MEDIA_SERVICE_URL = stub.url;
  });

  afterAll(async () => {
    config.MEDIA_SERVICE_URL = originalMediaUrl;
    config.SHARING_SERVICE_URL = originalSharingUrl;
    await stub.close();
    await sharingStub.close();
  });

  beforeEach(() => {
    mediaOverrides = new Map();
    sharingPermissions = new Map();
    stub.requests.length = 0;
    sharingStub.requests.length = 0;
  });

  afterEach(() => {
    config.RATE_LIMIT_ENABLED = false;
  });

  async function createAlbum(
    auth: Record<string, string> = ownerAuth,
    body: Record<string, unknown> = { title: 'Summer Trip', description: 'Photos from the coast' },
  ): Promise<{ albumId: string; title: string; description: string | null }> {
    const response = await request(app).post('/api/v1/albums').set(auth).send(body);
    expect(response.status).toBe(201);
    return response.body.data;
  }

  async function getOutbox(): Promise<OutboxRow[]> {
    return prisma.albumOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
  }

  async function addMedia(
    albumId: string,
    mediaId: string,
    auth: Record<string, string> = ownerAuth,
  ) {
    return request(app)
      .post(`/api/v1/albums/${albumId}/media`)
      .set(auth)
      .send({ mediaId });
  }

  it('requires authentication for every album route and returns the standard error envelope', async () => {
    const albumId = randomUUID();
    const mediaId = randomUUID();
    const responses = await Promise.all([
      request(app).get('/api/v1/albums'),
      request(app).post('/api/v1/albums').send({ title: 'x' }),
      request(app).get(`/api/v1/albums/${albumId}`),
      request(app).patch(`/api/v1/albums/${albumId}`).send({ title: 'x' }),
      request(app).delete(`/api/v1/albums/${albumId}`),
      request(app).get(`/api/v1/albums/${albumId}/media`),
      request(app).post(`/api/v1/albums/${albumId}/media`).send({ mediaId }),
      request(app).delete(`/api/v1/albums/${albumId}/media/${mediaId}`),
      request(app).put(`/api/v1/albums/${albumId}/media/order`).send({ orderedMediaIds: [] }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error).toMatchObject({
        code: 'UNAUTHENTICATED',
        message: 'Authentication is required.',
      });
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    }
  });

  it('creates an album atomically with album.created outbox event and exact payload', async () => {
    const response = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: '  Summer Trip  ', description: '  Photos from the coast  ' });

    expect(response.status).toBe(201);
    const data = response.body.data;
    expect(data).toEqual({
      albumId: expect.stringMatching(UUID_PATTERN),
      ownerId: TEST_USER_ID,
      title: 'Summer Trip',
      description: 'Photos from the coast',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(data).not.toHaveProperty('id');
    expect(data).not.toHaveProperty('deletedAt');
    expect(new Date(data.createdAt).toISOString()).toBe(data.createdAt);

    const row = await prisma.album.findUniqueOrThrow({ where: { id: data.albumId } });
    expect(row.ownerId).toBe(TEST_USER_ID);
    expect(row.deletedAt).toBeNull();

    const events = await getOutbox();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'album.created',
      eventVersion: 1,
      correlationId: response.headers['x-request-id'],
      status: 'PENDING',
      attemptCount: 0,
      publishedAt: null,
    });
    expect(events[0]!.payload).toEqual({
      albumId: data.albumId,
      ownerId: TEST_USER_ID,
      title: 'Summer Trip',
      createdAt: data.createdAt,
    });
    expect(events[0]!.occurredAt.toISOString()).toBe(data.createdAt);
  });

  it('validates bodies, params and query strings strictly', async () => {
    const albumId = randomUUID();

    const unknownBody = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: 'Trip', ownerId: TEST_USER_ID });
    expect(unknownBody.status).toBe(400);
    expect(unknownBody.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(unknownBody.body.error.details)).toBe(true);

    const blankTitle = await request(app)
      .post('/api/v1/albums')
      .set(ownerAuth)
      .send({ title: '   ' });
    expect(blankTitle.status).toBe(400);

    const badParams = await request(app).get('/api/v1/albums/not-a-uuid').set(ownerAuth);
    expect(badParams.status).toBe(400);
    expect(badParams.body.error.code).toBe('VALIDATION_ERROR');

    const badPageSize = await request(app)
      .get('/api/v1/albums?pageSize=101')
      .set(ownerAuth);
    expect(badPageSize.status).toBe(400);
    expect(badPageSize.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'pageSize' })]),
    );

    const unknownQuery = await request(app)
      .get('/api/v1/albums?sortBy=ownerId')
      .set(ownerAuth);
    expect(unknownQuery.status).toBe(400);

    const unknownSort = await request(app)
      .get('/api/v1/albums?foo=bar')
      .set(ownerAuth);
    expect(unknownSort.status).toBe(400);

    const emptyPatch = await request(app)
      .patch(`/api/v1/albums/${albumId}`)
      .set(ownerAuth)
      .send({});
    expect(emptyPatch.status).toBe(400);

    const addUnknown = await request(app)
      .post(`/api/v1/albums/${albumId}/media`)
      .set(ownerAuth)
      .send({ mediaId: randomUUID(), position: 0 });
    expect(addUnknown.status).toBe(400);
    expect(stub.requests).toHaveLength(0);
  });

  it('lists only the caller albums with deterministic pagination and sorting', async () => {
    await createAlbum(ownerAuth, { title: 'Bravo' });
    await createAlbum(ownerAuth, { title: 'Alpha' });
    await createAlbum(ownerAuth, { title: 'Charlie' });
    await createAlbum(otherAuth, { title: 'Other User Album' });

    const firstPage = await request(app)
      .get('/api/v1/albums?page=1&pageSize=2&sortBy=title&sortOrder=asc')
      .set(ownerAuth);
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.data.map((album: { title: string }) => album.title)).toEqual([
      'Alpha',
      'Bravo',
    ]);
    expect(firstPage.body.meta).toEqual({
      page: 1,
      pageSize: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    for (const album of firstPage.body.data) {
      expect(album.ownerId).toBe(TEST_USER_ID);
      expect(album.albumId).toMatch(UUID_PATTERN);
    }

    const secondPage = await request(app)
      .get('/api/v1/albums?page=2&pageSize=2&sortBy=title&sortOrder=asc')
      .set(ownerAuth);
    expect(secondPage.status).toBe(200);
    expect(secondPage.body.data.map((album: { title: string }) => album.title)).toEqual([
      'Charlie',
    ]);
    expect(secondPage.body.meta).toMatchObject({
      page: 2,
      totalPages: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });

    const otherList = await request(app).get('/api/v1/albums').set(otherAuth);
    expect(otherList.status).toBe(200);
    expect(otherList.body.data).toHaveLength(1);
    expect(otherList.body.data[0].title).toBe('Other User Album');

    const emptyPage = await request(app)
      .get('/api/v1/albums?page=99&pageSize=20')
      .set(ownerAuth);
    expect(emptyPage.status).toBe(200);
    expect(emptyPage.body.data).toEqual([]);
    expect(emptyPage.body.meta).toEqual({
      page: 99,
      pageSize: 20,
      total: 3,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });

  it('enforces album ownership on reads and updates', async () => {
    const album = await createAlbum();

    const own = await request(app).get(`/api/v1/albums/${album.albumId}`).set(ownerAuth);
    expect(own.status).toBe(200);
    expect(own.body.data).toEqual({
      albumId: album.albumId,
      ownerId: TEST_USER_ID,
      title: 'Summer Trip',
      description: 'Photos from the coast',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      effectivePermission: 'EDIT',
    });

    const otherRead = await request(app)
      .get(`/api/v1/albums/${album.albumId}`)
      .set(otherAuth);
    expect(otherRead.status).toBe(403);
    expect(otherRead.body.error.code).toBe('FORBIDDEN');

    const missing = await request(app).get(`/api/v1/albums/${randomUUID()}`).set(ownerAuth);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');

    const otherPatch = await request(app)
      .patch(`/api/v1/albums/${album.albumId}`)
      .set(otherAuth)
      .send({ title: 'Hijacked' });
    expect(otherPatch.status).toBe(403);
    expect(await getOutbox()).toHaveLength(1);
  });

  it('updates metadata with changedFields and emits album.updated only on real changes', async () => {
    const album = await createAlbum();

    const updateTitle = await request(app)
      .patch(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth)
      .send({ title: 'Renamed' });
    expect(updateTitle.status).toBe(200);
    expect(updateTitle.body.data).toMatchObject({
      albumId: album.albumId,
      title: 'Renamed',
      description: 'Photos from the coast',
    });

    let events = await getOutbox();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      eventType: 'album.updated',
      correlationId: updateTitle.headers['x-request-id'],
    });
    expect(events[1]!.payload).toEqual({
      albumId: album.albumId,
      ownerId: TEST_USER_ID,
      changedFields: ['title'],
      updatedAt: updateTitle.body.data.updatedAt,
    });

    const updateBoth = await request(app)
      .patch(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth)
      .send({ title: 'Final', description: null });
    expect(updateBoth.status).toBe(200);
    expect(updateBoth.body.data.description).toBeNull();
    events = await getOutbox();
    expect(events).toHaveLength(3);
    expect(events[2]!.payload).toEqual({
      albumId: album.albumId,
      ownerId: TEST_USER_ID,
      changedFields: ['title', 'description'],
      updatedAt: updateBoth.body.data.updatedAt,
    });

    const noOp = await request(app)
      .patch(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth)
      .send({ title: 'Final', description: null });
    expect(noOp.status).toBe(200);
    expect(noOp.body.data.updatedAt).toBe(updateBoth.body.data.updatedAt);
    expect(await getOutbox()).toHaveLength(3);
  });

  it('validates media via Media Service, forwards bearer token/request id and appends positions', async () => {
    const album = await createAlbum();
    const media1 = randomUUID();
    const media2 = randomUUID();
    const media3 = randomUUID();
    mediaOverrides.set(media1, { status: 'READY' });
    mediaOverrides.set(media2, { status: 'PENDING' });
    mediaOverrides.set(media3, { status: 'PROCESSING' });

    const first = await addMedia(album.albumId, media1);
    expect(first.status).toBe(201);
    expect(first.body.data).toEqual({
      albumId: album.albumId,
      mediaId: media1,
      position: 0,
      addedAt: expect.any(String),
    });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'GET',
      url: `/api/v1/media-items/${media1}`,
      headers: {
        authorization: `Bearer ${ownerToken}`,
        'x-request-id': first.headers['x-request-id'],
      },
    });

    const events = await getOutbox();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      eventType: 'album.media_added',
      correlationId: first.headers['x-request-id'],
    });
    expect(events[1]!.payload).toEqual({
      albumId: album.albumId,
      mediaId: media1,
      ownerId: TEST_USER_ID,
      position: 0,
      addedAt: first.body.data.addedAt,
    });
    expect(events[1]!.occurredAt.toISOString()).toBe(first.body.data.addedAt);

    const second = await addMedia(album.albumId, media2);
    expect(second.status).toBe(201);
    expect(second.body.data.position).toBe(1);
    const third = await addMedia(album.albumId, media3);
    expect(third.status).toBe(201);
    expect(third.body.data.position).toBe(2);

    const list = await request(app)
      .get(`/api/v1/albums/${album.albumId}/media?page=1&pageSize=2`)
      .set(ownerAuth);
    expect(list.status).toBe(200);
    expect(list.body.data.map((item: { mediaId: string; position: number }) => [item.mediaId, item.position])).toEqual([
      [media1, 0],
      [media2, 1],
    ]);
    expect(list.body.meta).toEqual({
      page: 1,
      pageSize: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const page2 = await request(app)
      .get(`/api/v1/albums/${album.albumId}/media?page=2&pageSize=2`)
      .set(ownerAuth);
    expect(page2.body.data.map((item: { mediaId: string }) => item.mediaId)).toEqual([media3]);
    expect(page2.body.meta).toMatchObject({
      total: 3,
      totalPages: 2,
      hasNextPage: false,
      hasPreviousPage: true,
    });
  });

  it('ignores a caller-supplied X-Request-Id and forwards its freshly generated id to Media', async () => {
    const album = await createAlbum();
    const mediaId = randomUUID();
    const callerRequestId = '11111111-1111-4111-8111-111111111111';

    const response = await request(app)
      .post(`/api/v1/albums/${album.albumId}/media`)
      .set(ownerAuth)
      .set('X-Request-Id', callerRequestId)
      .send({ mediaId });

    expect(response.status).toBe(201);
    expect(response.headers['x-request-id']).toMatch(UUID_PATTERN);
    expect(response.headers['x-request-id']).not.toBe(callerRequestId);
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]!.headers['x-request-id']).toBe(
      response.headers['x-request-id'],
    );
    expect(stub.requests[0]!.headers['x-request-id']).not.toBe(callerRequestId);

    const events = await getOutbox();
    const added = events.find((event) => event.eventType === 'album.media_added');
    expect(added?.correlationId).toBe(response.headers['x-request-id']);
  });

  it('rejects duplicate, failed, inaccessible, missing and unavailable media without state changes', async () => {
    const album = await createAlbum();
    const readyMedia = randomUUID();
    const failedMedia = randomUUID();
    const foreignMedia = randomUUID();
    const missingMedia = randomUUID();
    const unavailableMedia = randomUUID();
    mediaOverrides.set(readyMedia, { status: 'READY' });
    mediaOverrides.set(failedMedia, { status: 'FAILED' });
    mediaOverrides.set(foreignMedia, { ownerId: TEST_OTHER_USER_ID });
    mediaOverrides.set(missingMedia, { notFound: true });
    mediaOverrides.set(unavailableMedia, { serverError: true });

    expect((await addMedia(album.albumId, readyMedia)).status).toBe(201);

    const duplicate = await addMedia(album.albumId, readyMedia);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');

    const failed = await addMedia(album.albumId, failedMedia);
    expect(failed.status).toBe(409);
    expect(failed.body.error.code).toBe('CONFLICT');

    const foreign = await addMedia(album.albumId, foreignMedia);
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('FORBIDDEN');

    const missing = await addMedia(album.albumId, missingMedia);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('MEDIA_NOT_FOUND');

    const unavailable = await addMedia(album.albumId, unavailableMedia);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error.code).toBe('SERVICE_UNAVAILABLE');

    expect(await prisma.albumMedia.count()).toBe(1);
    const events = await getOutbox();
    expect(events.filter((event) => event.eventType === 'album.media_added')).toHaveLength(1);

    // Other owner's album fails before any Media Service call.
    const otherAlbum = await createAlbum(otherAuth, { title: 'Other Album' });
    const requestCountBefore = stub.requests.length;
    const otherAdd = await addMedia(otherAlbum.albumId, readyMedia);
    expect(otherAdd.status).toBe(403);
    expect(stub.requests).toHaveLength(requestCountBefore);

    const missingAlbum = await addMedia(randomUUID(), readyMedia);
    expect(missingAlbum.status).toBe(404);
    expect(stub.requests).toHaveLength(requestCountBefore);
  });

  it('allows shared EDIT recipients to add their own media and rejects COMMENT/VIEW recipients', async () => {
    const album = await createAlbum();
    const sharedMedia = randomUUID();
    const deniedMedia = randomUUID();
    mediaOverrides.set(sharedMedia, { ownerId: TEST_OTHER_USER_ID });
    mediaOverrides.set(deniedMedia, { ownerId: TEST_OTHER_USER_ID });

    sharingPermissions.set(album.albumId, 'EDIT');
    const added = await addMedia(album.albumId, sharedMedia, otherAuth);
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({
      albumId: album.albumId,
      mediaId: sharedMedia,
      position: 0,
    });
    expect(sharingStub.requests[0]).toMatchObject({
      method: 'POST',
      url: '/api/v1/sharing/access-checks',
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(JSON.parse(sharingStub.requests[0]!.body)).toMatchObject({
      resourceType: 'ALBUM',
      resourceId: album.albumId,
      requiredPermission: 'EDIT',
    });
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'GET',
      url: `/api/v1/media-items/${sharedMedia}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });

    for (const permission of ['COMMENT', 'VIEW'] as const) {
      sharingPermissions.set(album.albumId, permission);
      const requestCountBefore = stub.requests.length;
      const denied = await addMedia(album.albumId, deniedMedia, otherAuth);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
      expect(stub.requests).toHaveLength(requestCountBefore);
    }

    // Shared EDIT recipients still cannot attach media they do not own.
    const foreignMedia = randomUUID();
    mediaOverrides.set(foreignMedia, { ownerId: TEST_USER_ID });
    sharingPermissions.set(album.albumId, 'EDIT');
    const foreign = await addMedia(album.albumId, foreignMedia, otherAuth);
    expect(foreign.status).toBe(403);
    expect(foreign.body.error.code).toBe('FORBIDDEN');

    expect(await prisma.albumMedia.count({ where: { albumId: album.albumId } })).toBe(1);
  });

  it('removes membership, compacts positions and emits album.media_removed', async () => {
    const album = await createAlbum();
    const media = [randomUUID(), randomUUID(), randomUUID()];
    for (const mediaId of media) {
      expect((await addMedia(album.albumId, mediaId)).status).toBe(201);
    }

    const remove = await request(app)
      .delete(`/api/v1/albums/${album.albumId}/media/${media[1]}`)
      .set(ownerAuth);
    expect(remove.status).toBe(204);
    expect(remove.text).toBe('');

    const events = await getOutbox();
    const removedEvent = events[events.length - 1]!;
    expect(removedEvent.eventType).toBe('album.media_removed');
    expect(removedEvent.correlationId).toBe(remove.headers['x-request-id']);
    expect(removedEvent.payload).toEqual({
      albumId: album.albumId,
      mediaId: media[1],
      ownerId: TEST_USER_ID,
      removedAt: expect.any(String),
    });
    expect(removedEvent.occurredAt.toISOString()).toBe(
      (removedEvent.payload as { removedAt: string }).removedAt,
    );

    const list = await request(app)
      .get(`/api/v1/albums/${album.albumId}/media`)
      .set(ownerAuth);
    expect(
      list.body.data.map((item: { mediaId: string; position: number }) => [
        item.mediaId,
        item.position,
      ]),
    ).toEqual([
      [media[0], 0],
      [media[2], 1],
    ]);

    const again = await request(app)
      .delete(`/api/v1/albums/${album.albumId}/media/${media[1]}`)
      .set(ownerAuth);
    expect(again.status).toBe(404);

    const otherAlbum = await createAlbum(otherAuth, { title: 'Other' });
    const denied = await request(app)
      .delete(`/api/v1/albums/${otherAlbum.albumId}/media/${media[0]}`)
      .set(otherAuth);
    expect(denied.status).toBe(404);
  });

  it('reorders complete membership authoritatively and emits album.media_reordered', async () => {
    const album = await createAlbum();
    const media = [randomUUID(), randomUUID(), randomUUID()];
    for (const mediaId of media) {
      expect((await addMedia(album.albumId, mediaId)).status).toBe(201);
    }

    const newOrder = [media[2], media[0], media[1]];
    const reordered = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: newOrder });
    expect(reordered.status).toBe(200);
    expect(reordered.body.data).toEqual({
      albumId: album.albumId,
      orderedMediaIds: newOrder,
      reorderedAt: expect.any(String),
    });

    const events = await getOutbox();
    const reorderedEvent = events[events.length - 1]!;
    expect(reorderedEvent.eventType).toBe('album.media_reordered');
    expect(reorderedEvent.correlationId).toBe(reordered.headers['x-request-id']);
    expect(reorderedEvent.payload).toEqual({
      albumId: album.albumId,
      ownerId: TEST_USER_ID,
      orderedMediaIds: newOrder,
      reorderedAt: reordered.body.data.reorderedAt,
    });

    const list = await request(app)
      .get(`/api/v1/albums/${album.albumId}/media`)
      .set(ownerAuth);
    expect(
      list.body.data.map((item: { mediaId: string; position: number }) => [
        item.mediaId,
        item.position,
      ]),
    ).toEqual([
      [newOrder[0], 0],
      [newOrder[1], 1],
      [newOrder[2], 2],
    ]);

    const countBeforeInvalid = (await getOutbox()).length;
    const incomplete = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: [media[0], media[1]] });
    expect(incomplete.status).toBe(409);
    expect(incomplete.body.error.code).toBe('CONFLICT');

    const extra = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: [...newOrder, randomUUID()] });
    expect(extra.status).toBe(409);

    const duplicate = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: [media[0], media[0], media[1]] });
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.error.code).toBe('VALIDATION_ERROR');

    const unknownField = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: newOrder, ownerId: TEST_USER_ID });
    expect(unknownField.status).toBe(400);

    const otherReorder = await request(app)
      .put(`/api/v1/albums/${album.albumId}/media/order`)
      .set(otherAuth)
      .send({ orderedMediaIds: newOrder });
    expect(otherReorder.status).toBe(403);

    expect(await getOutbox()).toHaveLength(countBeforeInvalid);

    // Removing a media id after reorder still keeps the remaining list valid.
    const emptyAlbum = await createAlbum();
    const emptyReorder = await request(app)
      .put(`/api/v1/albums/${emptyAlbum.albumId}/media/order`)
      .set(ownerAuth)
      .send({ orderedMediaIds: [] });
    expect(emptyReorder.status).toBe(200);
  });

  it('soft-deletes an album, removes memberships and emits only album.deleted', async () => {
    const album = await createAlbum();
    const mediaId = randomUUID();
    expect((await addMedia(album.albumId, mediaId)).status).toBe(201);
    const eventsBeforeDelete = await getOutbox();

    const remove = await request(app)
      .delete(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth);
    expect(remove.status).toBe(204);
    expect(remove.text).toBe('');

    const row = await prisma.album.findUniqueOrThrow({ where: { id: album.albumId } });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(await prisma.albumMedia.count({ where: { albumId: album.albumId } })).toBe(0);

    const eventsAfterDelete = await getOutbox();
    expect(eventsAfterDelete).toHaveLength(eventsBeforeDelete.length + 1);
    const deletedEvent = eventsAfterDelete[eventsAfterDelete.length - 1]!;
    expect(deletedEvent.eventType).toBe('album.deleted');
    expect(deletedEvent.correlationId).toBe(remove.headers['x-request-id']);
    expect(deletedEvent.payload).toEqual({
      albumId: album.albumId,
      ownerId: TEST_USER_ID,
      deletedAt: row.deletedAt!.toISOString(),
    });
    expect(
      eventsAfterDelete.filter((event) => event.eventType === 'album.media_removed'),
    ).toHaveLength(0);

    const readDeleted = await request(app)
      .get(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth);
    expect(readDeleted.status).toBe(404);

    const deleteAgain = await request(app)
      .delete(`/api/v1/albums/${album.albumId}`)
      .set(ownerAuth);
    expect(deleteAgain.status).toBe(404);

    const otherAlbum = await createAlbum(otherAuth, { title: 'Other' });
    const denied = await request(app)
      .delete(`/api/v1/albums/${otherAlbum.albumId}`)
      .set(ownerAuth);
    expect(denied.status).toBe(403);
  });
});

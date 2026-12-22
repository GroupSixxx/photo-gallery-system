import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import { albumMediaRepository } from '../../src/repositories/album-media.repository';
import { AlbumService } from '../../src/services/album.service';
import { MediaEventsService } from '../../src/services/media-events.service';
import { bearer, signTestAccessToken, TEST_USER_ID } from '../helpers/auth';
import { deferred } from '../helpers/fake-amqp';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { eventBody, makeMediaEvent } from '../helpers/media-events';
import { waitForCondition } from '../helpers/rabbitmq';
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

  describe('Advisory lock UUID case canonicalization (integration)', () => {
    /**
     * PostgreSQL accepts UUID strings with different letter casing as the same
     * UUID value. The advisory lock key must be derived from the canonical form
     * (produced by casting to `uuid` and back to `text`) so that a lowercase
     * and an uppercase representation of the same UUID contend on exactly one
     * lock rather than racing past each other.
     */
    it('lowercase and uppercase forms of the same UUID contend on the same advisory lock', async () => {
      const baseUuid = randomUUID(); // always lowercase from randomUUID()
      const lowercaseUuid = baseUuid;
      const uppercaseUuid = baseUuid.toUpperCase();

      const tx1LockAcquired = deferred<void>();
      const tx1Release = deferred<void>();
      let tx1AcquiredAt = 0;
      let tx2AcquiredAt = 0;

      const tx1Promise = prisma.$transaction(
        async (tx) => {
          await albumMediaRepository.lockMedia(lowercaseUuid, tx);
          tx1AcquiredAt = Date.now();
          tx1LockAcquired.resolve();
          await tx1Release.promise;
        },
        { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 10_000 },
      );

      await tx1LockAcquired.promise;

      const tx2Promise = prisma.$transaction(
        async (tx) => {
          await albumMediaRepository.lockMedia(uppercaseUuid, tx);
          tx2AcquiredAt = Date.now();
        },
        { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 10_000 },
      );

      await waitForCondition(
        async () => {
          const rows = await prisma.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS "count"
            FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted
          `;
          return (rows[0]?.count ?? 0) > 0;
        },
        { description: 'advisory lock waiter for uppercase UUID', timeoutMs: 5_000 },
      );

      tx1Release.resolve();
      await Promise.all([tx1Promise, tx2Promise]);

      expect(tx2AcquiredAt).toBeGreaterThanOrEqual(tx1AcquiredAt);
    });

    it('serializes lowercase addAlbumMedia against uppercase media.deleted cleanup and enforces the tombstone', async () => {
      const silentLog = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
      const localStubClient = {
        async getMediaItem({ mediaId }: { mediaId: string }) {
          return { mediaId, ownerId: TEST_USER_ID, status: 'READY' as const };
        },
      };
      const workingService = new AlbumService({ mediaClient: localStubClient, log: silentLog });
      const album = await workingService.createAlbum(TEST_USER_ID, { title: 'Case Canonical Add vs Cleanup' });

      const lowercaseMediaId = randomUUID();
      const uppercaseMediaId = lowercaseMediaId.toUpperCase();

      const lockHeld = deferred<void>();
      const releaseAdd = deferred<void>();
      let paused = false;
      let addIsolation = '';
      let cleanupIsolation = '';

      const pausedAddService = new AlbumService({
        mediaClient: localStubClient,
        log: silentLog,
        albumMedia: {
          ...albumMediaRepository,
          async insert(input, client = prisma) {
            const isoRows = await client.$queryRaw<Array<{ isolation: string }>>`
              SELECT current_setting('transaction_isolation') AS "isolation"
            `;
            addIsolation = isoRows[0]?.isolation ?? '';
            const inserted = await albumMediaRepository.insert(input, client);
            if (!paused) {
              paused = true;
              lockHeld.resolve();
              await releaseAdd.promise;
            }
            return inserted;
          },
        },
      });

      const eventsService = new MediaEventsService({
        log: silentLog,
        albumMedia: {
          ...albumMediaRepository,
          async lockAlbumsContainingMedia(mediaId, client = prisma) {
            const isoRows = await client.$queryRaw<Array<{ isolation: string }>>`
              SELECT current_setting('transaction_isolation') AS "isolation"
            `;
            cleanupIsolation = isoRows[0]?.isolation ?? '';
            return albumMediaRepository.lockAlbumsContainingMedia(mediaId, client);
          },
        },
      });

      // 1-2. Start add operation with lowercase UUID and hold the advisory lock.
      const addPromise = pausedAddService.addAlbumMedia({
        albumId: album.albumId,
        callerId: TEST_USER_ID,
        mediaId: lowercaseMediaId,
        bearerToken: 'token',
      });
      await lockHeld.promise;

      // 3. Start cleanup operation using the same UUID in uppercase.
      const event = makeMediaEvent({
        data: {
          mediaId: uppercaseMediaId,
          ownerId: TEST_USER_ID,
          deletedAt: '2026-12-22T13:10:00.000Z',
        },
      });
      const cleanupPromise = eventsService.ingestEvent(eventBody(event), 0, 5);

      // 4. Confirm PostgreSQL blocks cleanup on the same advisory lock.
      await waitForCondition(
        async () => {
          const rows = await prisma.$queryRaw<Array<{ count: number }>>`
            SELECT count(*)::int AS "count"
            FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted
          `;
          return (rows[0]?.count ?? 0) > 0;
        },
        { description: 'uppercase cleanup waiting on lowercase add advisory lock', timeoutMs: 5_000 },
      );

      // 5. Release the first transaction.
      releaseAdd.resolve();
      const added = await addPromise;
      const cleanupResult = await cleanupPromise;

      // 6. Verify serialized completion, READ COMMITTED isolation, and tombstone protection.
      expect(added.mediaId).toBe(lowercaseMediaId);
      expect(cleanupResult).toEqual({ action: 'ack', status: 'applied' });
      expect(addIsolation).toBe('read committed');
      expect(cleanupIsolation).toBe('read committed');
      expect(await prisma.albumMedia.count({ where: { mediaId: lowercaseMediaId } })).toBe(0);
      expect(
        await prisma.processedMediaEvent.count({
          where: { mediaId: lowercaseMediaId, eventType: 'media.deleted' },
        }),
      ).toBe(1);

      // Subsequent re-add is blocked by the persisted deletion tombstone.
      await expect(
        workingService.addAlbumMedia({
          albumId: album.albumId,
          callerId: TEST_USER_ID,
          mediaId: lowercaseMediaId,
          bearerToken: 'token',
        }),
      ).rejects.toMatchObject({ statusCode: 409, code: 'CONFLICT' });
      expect(await prisma.albumMedia.count({ where: { mediaId: lowercaseMediaId } })).toBe(0);
    });
  });
});

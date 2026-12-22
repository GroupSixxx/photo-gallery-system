/**
 * Verifies that the two transaction paths responsible for membership mutations
 * and deletion tombstone recording actually configure PostgreSQL READ COMMITTED
 * isolation, rather than relying on a server-side default.
 *
 * Both services wire `defaultTransact` as the production `TransactionRunner`,
 * which calls `prisma.$transaction(callback, { isolationLevel: 'ReadCommitted',
 * ... })`. These tests spy on `prisma.$transaction` to confirm the option is
 * forwarded without needing a live database connection.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi, afterEach } from 'vitest';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../src/lib/prisma';
import { AlbumService, type AlbumServiceDependencies } from '../../src/services/album.service';
import { MediaEventsService } from '../../src/services/media-events.service';
import { TEST_USER_ID } from '../helpers/auth';

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// A minimal transaction client stub passed to the callback by the spy.
// ---------------------------------------------------------------------------

function makeTxStub(): Prisma.TransactionClient {
  const mediaId = randomUUID();
  const albumId = randomUUID();
  return {
    $executeRaw: vi.fn(async () => 0),
    $queryRaw: vi.fn(async () => []),
    album: {
      findUnique: vi.fn(async () => ({
        id: albumId,
        ownerId: TEST_USER_ID,
        title: 'T',
        description: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      })),
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: albumId,
        ownerId: TEST_USER_ID,
        title: 'T',
        description: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...args.data,
      })),
      update: vi.fn(async () => ({
        id: albumId,
        ownerId: TEST_USER_ID,
        title: 'T',
        description: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
      })),
    },
    albumMedia: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        albumId,
        mediaId,
        position: 0,
        addedAt: new Date(),
        ...args.data,
      })),
      count: vi.fn(async () => 0),
    },
    processedMediaEvent: {
      createMany: vi.fn(async () => ({ count: 1 })),
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
    },
    albumOutboxEvent: {
      create: vi.fn(async () => ({})),
    },
  } as unknown as Prisma.TransactionClient;
}

// ---------------------------------------------------------------------------
// AlbumService — addAlbumMedia
// ---------------------------------------------------------------------------

describe('AlbumService transaction isolation', () => {
  it('passes isolationLevel ReadCommitted to prisma.$transaction for addAlbumMedia', async () => {
    const tx = makeTxStub();
    const capturedOptions: unknown[] = [];

    // Spy intercepts the real prisma.$transaction call made by defaultTransact,
    // runs the callback against the stub client, and records the options.
    vi.spyOn(prisma, '$transaction').mockImplementation(
      async (callbackOrArray: unknown, options?: unknown) => {
        capturedOptions.push(options);
        if (typeof callbackOrArray === 'function') {
          return (callbackOrArray as (tx: Prisma.TransactionClient) => Promise<unknown>)(tx);
        }
        return Promise.resolve([]);
      },
    );

    const mediaId = randomUUID();
    const albumId = randomUUID();

    const service = new AlbumService({
      // No `transact` injected — uses the production defaultTransact which
      // calls prisma.$transaction with the isolation level options.
      albums: {
        findActiveById: vi.fn(async () => ({
          id: albumId,
          ownerId: TEST_USER_ID,
          title: 'T',
          description: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        })),
        findActiveByIdForUpdate: vi.fn(async () => ({
          id: albumId,
          ownerId: TEST_USER_ID,
          title: 'T',
          description: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        })),
        create: vi.fn(async () => ({
          id: albumId,
          ownerId: TEST_USER_ID,
          title: 'T',
          description: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        })),
        update: vi.fn(async () => ({
          id: albumId,
          ownerId: TEST_USER_ID,
          title: 'T',
          description: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: null,
        })),
        softDelete: vi.fn(async () => ({
          id: albumId,
          ownerId: TEST_USER_ID,
          title: 'T',
          description: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          deletedAt: new Date(),
        })),
        listByOwner: vi.fn(async () => ({ items: [], total: 0 })),
      } as unknown as AlbumServiceDependencies['albums'],
      albumMedia: {
        lockMedia: vi.fn(async () => undefined),
        findByAlbumAndMedia: vi.fn(async () => null),
        nextPosition: vi.fn(async () => 0),
        insert: vi.fn(async () => ({
          albumId,
          mediaId,
          position: 0,
          addedAt: new Date(),
        })),
        findAllByAlbum: vi.fn(async () => []),
        removeAllForAlbum: vi.fn(async () => 0),
        removeMembership: vi.fn(async () => 0),
        replacePositions: vi.fn(async () => undefined),
      } as unknown as AlbumServiceDependencies['albumMedia'],
      outbox: { enqueue: vi.fn(async () => undefined) } as unknown as AlbumServiceDependencies['outbox'],
      processedEvents: { hasDeletionTombstone: vi.fn(async () => false) },
      mediaClient: {
        getMediaItem: vi.fn(async () => ({
          mediaId,
          ownerId: TEST_USER_ID,
          status: 'READY' as const,
        })),
      },
    });

    await service.addAlbumMedia({
      albumId,
      callerId: TEST_USER_ID,
      mediaId,
      bearerToken: 'tok',
    });

    // prisma.$transaction must have been called with isolationLevel ReadCommitted.
    expect(capturedOptions.length).toBeGreaterThan(0);
    expect(capturedOptions[0]).toMatchObject({ isolationLevel: 'ReadCommitted' });
  });

  it('aborts with an invariant error without out-of-order locking if unlocked albums appear after DELETE', async () => {
    const tx = makeTxStub();
    const log = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const replacePositions = vi.fn(async () => undefined);

    const service = new MediaEventsService({
      transact: async (callback) => callback(tx),
      processedEvents: { record: vi.fn(async () => true) },
      albumMedia: {
        lockMedia: vi.fn(async () => undefined),
        lockAlbumsContainingMedia: vi.fn(async () => ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']),
        removeAllForMedia: vi.fn(async () => [
          'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        ]),
        findAllByAlbum: vi.fn(async () => []),
        replacePositions,
      },
      log,
    });

    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.deleted',
        occurredAt: new Date().toISOString(),
        service: 'media-service',
        version: 1,
        data: {
          mediaId: randomUUID(),
          ownerId: TEST_USER_ID,
          deletedAt: new Date().toISOString(),
        },
      }),
      'utf8',
    );

    const decision = await service.ingestEvent(rawBody, 0, 5);
    expect(decision).toEqual({ action: 'retry', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' });
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Invariant violation'),
      expect.objectContaining({
        newlySeenAlbumIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
      }),
    );
    expect(replacePositions).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// MediaEventsService — applyDeletedEvent (media.deleted cleanup)
// ---------------------------------------------------------------------------

describe('MediaEventsService transaction isolation', () => {
  it('passes isolationLevel ReadCommitted to prisma.$transaction for media.deleted cleanup', async () => {
    const tx = makeTxStub();
    const capturedOptions: unknown[] = [];

    vi.spyOn(prisma, '$transaction').mockImplementation(
      async (callbackOrArray: unknown, options?: unknown) => {
        capturedOptions.push(options);
        if (typeof callbackOrArray === 'function') {
          return (callbackOrArray as (tx: Prisma.TransactionClient) => Promise<unknown>)(tx);
        }
        return Promise.resolve([]);
      },
    );

    const log = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const service = new MediaEventsService({
      // No `transact` injected — uses the production defaultTransact.
      processedEvents: {
        record: vi.fn(async () => true),
      },
      albumMedia: {
        lockMedia: vi.fn(async () => undefined),
        lockAlbumsContainingMedia: vi.fn(async () => []),
        removeAllForMedia: vi.fn(async () => []),
        findAllByAlbum: vi.fn(async () => []),
        replacePositions: vi.fn(async () => undefined),
      },
      log,
    });

    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.deleted',
        occurredAt: new Date().toISOString(),
        service: 'media-service',
        version: 1,
        data: {
          mediaId: randomUUID(),
          ownerId: TEST_USER_ID,
          deletedAt: new Date().toISOString(),
        },
      }),
      'utf8',
    );

    const result = await service.ingestEvent(rawBody, 0, 5);
    expect(result).toEqual({ action: 'ack', status: 'applied' });

    // prisma.$transaction must have been called with isolationLevel ReadCommitted.
    expect(capturedOptions.length).toBeGreaterThan(0);
    expect(capturedOptions[0]).toMatchObject({ isolationLevel: 'ReadCommitted' });
  });

  it('aborts with an invariant error without out-of-order locking if unlocked albums appear after DELETE', async () => {
    const tx = makeTxStub();
    const log = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const replacePositions = vi.fn(async () => undefined);

    const service = new MediaEventsService({
      transact: async (callback) => callback(tx),
      processedEvents: { record: vi.fn(async () => true) },
      albumMedia: {
        lockMedia: vi.fn(async () => undefined),
        lockAlbumsContainingMedia: vi.fn(async () => ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']),
        removeAllForMedia: vi.fn(async () => [
          'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        ]),
        findAllByAlbum: vi.fn(async () => []),
        replacePositions,
      },
      log,
    });

    const rawBody = Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.deleted',
        occurredAt: new Date().toISOString(),
        service: 'media-service',
        version: 1,
        data: {
          mediaId: randomUUID(),
          ownerId: TEST_USER_ID,
          deletedAt: new Date().toISOString(),
        },
      }),
      'utf8',
    );

    const decision = await service.ingestEvent(rawBody, 0, 5);
    expect(decision).toEqual({ action: 'retry', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' });
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining('Invariant violation'),
      expect.objectContaining({
        newlySeenAlbumIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
      }),
    );
    expect(replacePositions).not.toHaveBeenCalled();
  });
});

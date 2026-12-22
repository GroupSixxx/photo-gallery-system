import { randomUUID } from 'node:crypto';
import type { Album, AlbumMedia, Prisma } from '@prisma/client';
import { ALBUM_EVENT_TYPES, type AlbumEventType } from '../events/types';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { albumMediaRepository } from '../repositories/album-media.repository';
import { albumRepository, type AlbumSortField, type SortOrder } from '../repositories/album.repository';
import { outboxEventRepository } from '../repositories/outbox.repository';
import { processedMediaEventRepository } from '../repositories/processed-media-event.repository';
import { Errors } from '../utils/errors';
import { buildPaginationMeta, type PaginationMeta } from '../utils/pagination';
import { isAlbumMediaDuplicateViolation } from '../utils/prisma-errors';
import {
  ATTACHABLE_MEDIA_STATUSES,
  mediaServiceClient,
  type MediaValidationClient,
} from './media.client';

export interface AlbumDto {
  albumId: string;
  ownerId: string;
  title: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlbumMediaDto {
  albumId: string;
  mediaId: string;
  position: number;
  addedAt: string;
}

export interface ReorderResult {
  albumId: string;
  orderedMediaIds: string[];
  reorderedAt: string;
}

export interface PaginatedResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface CreateAlbumInput {
  title: string;
  description?: string | null;
}

export interface UpdateAlbumInput {
  title?: string;
  description?: string | null;
}

export interface ListAlbumsInput {
  page: number;
  pageSize: number;
  sortBy: AlbumSortField;
  sortOrder: SortOrder;
}

export interface ListAlbumMediaInput {
  page: number;
  pageSize: number;
}

export interface EventContext {
  correlationId?: string;
}

export type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    isolationLevel?: Prisma.TransactionIsolationLevel;
    maxWait?: number;
    timeout?: number;
  },
) => Promise<T>;

type AlbumRepository = typeof albumRepository;
type AlbumMediaRepository = typeof albumMediaRepository;
type OutboxRepository = Pick<typeof outboxEventRepository, 'enqueue'>;
type ProcessedEventsRepository = Pick<typeof processedMediaEventRepository, 'hasDeletionTombstone'>;
type LogSink = Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

export interface AlbumServiceDependencies {
  albums?: AlbumRepository;
  albumMedia?: AlbumMediaRepository;
  outbox?: OutboxRepository;
  processedEvents?: ProcessedEventsRepository;
  mediaClient?: MediaValidationClient;
  transact?: TransactionRunner;
  clock?: () => Date;
  generateEventId?: () => string;
  log?: LogSink;
}

const defaultTransact: TransactionRunner = (callback, options) =>
  prisma.$transaction(callback, {
    isolationLevel: 'ReadCommitted',
    maxWait: 5_000,
    timeout: 10_000,
    ...options,
  });

function toAlbumDto(album: Album): AlbumDto {
  return {
    albumId: album.id,
    ownerId: album.ownerId,
    title: album.title,
    description: album.description,
    createdAt: album.createdAt.toISOString(),
    updatedAt: album.updatedAt.toISOString(),
  };
}

function toAlbumMediaDto(membership: AlbumMedia): AlbumMediaDto {
  return {
    albumId: membership.albumId,
    mediaId: membership.mediaId,
    position: membership.position,
    addedAt: membership.addedAt.toISOString(),
  };
}

function assertOwner(album: Album, callerId: string): void {
  if (album.ownerId !== callerId) {
    throw Errors.forbidden('You do not have permission to access this album.');
  }
}

/**
 * Album Service business logic.
 *
 * Ownership is always derived from the verified JWT `sub` passed in as
 * `callerId`; no client-supplied identity field is consulted. Every state
 * mutation and its outbox event are written in one database transaction.
 * Membership adds acquire the per-media transaction advisory lock before the
 * parent album row lock, matching media.deletion cleanup lock ordering.
 */
export class AlbumService {
  private readonly albums: AlbumRepository;
  private readonly albumMedia: AlbumMediaRepository;
  private readonly outbox: OutboxRepository;
  private readonly processedEvents: ProcessedEventsRepository;
  private readonly mediaClient: MediaValidationClient;
  private readonly transact: TransactionRunner;
  private readonly clock: () => Date;
  private readonly generateEventId: () => string;
  private readonly log: LogSink;

  constructor(dependencies: AlbumServiceDependencies = {}) {
    this.albums = dependencies.albums ?? albumRepository;
    this.albumMedia = dependencies.albumMedia ?? albumMediaRepository;
    this.outbox = dependencies.outbox ?? outboxEventRepository;
    this.processedEvents = dependencies.processedEvents ?? processedMediaEventRepository;
    this.mediaClient = dependencies.mediaClient ?? mediaServiceClient;
    this.transact = dependencies.transact ?? defaultTransact;
    this.clock = dependencies.clock ?? (() => new Date());
    this.generateEventId = dependencies.generateEventId ?? randomUUID;
    this.log = dependencies.log ?? logger;
  }

  async listAlbums(
    ownerId: string,
    input: ListAlbumsInput,
  ): Promise<PaginatedResult<AlbumDto>> {
    const skip = (input.page - 1) * input.pageSize;
    const { items, total } = await this.albums.listByOwner({
      ownerId,
      skip,
      take: input.pageSize,
      sortBy: input.sortBy,
      sortOrder: input.sortOrder,
    });

    return {
      data: items.map(toAlbumDto),
      meta: buildPaginationMeta(input.page, input.pageSize, total),
    };
  }

  async getAlbum(albumId: string, callerId: string): Promise<AlbumDto> {
    const album = await this.albums.findActiveById(albumId);
    if (!album) {
      throw Errors.notFound('Album not found.');
    }
    assertOwner(album, callerId);
    return toAlbumDto(album);
  }

  async createAlbum(
    ownerId: string,
    input: CreateAlbumInput,
    context: EventContext = {},
  ): Promise<AlbumDto> {
    const albumId = randomUUID();
    const now = this.clock();

    const created = await this.transact(async (tx) => {
      const album = await this.albums.create(
        {
          id: albumId,
          ownerId,
          title: input.title,
          description: input.description ?? null,
          createdAt: now,
          updatedAt: now,
        },
        tx,
      );

      await this.enqueueEvent(
        tx,
        ALBUM_EVENT_TYPES.CREATED,
        {
          albumId: album.id,
          ownerId: album.ownerId,
          title: album.title,
          createdAt: album.createdAt.toISOString(),
        },
        album.createdAt,
        context.correlationId,
      );

      return album;
    });

    this.log.debug('Album created', { albumId: created.id, ownerId });
    return toAlbumDto(created);
  }

  async updateAlbum(
    albumId: string,
    callerId: string,
    input: UpdateAlbumInput,
    context: EventContext = {},
  ): Promise<AlbumDto> {
    const updated = await this.transact(async (tx) => {
      const album = await this.lockOwnedAlbum(albumId, callerId, tx);

      const changedFields: string[] = [];
      if (input.title !== undefined && input.title !== album.title) {
        changedFields.push('title');
      }
      if (input.description !== undefined && input.description !== album.description) {
        changedFields.push('description');
      }

      if (changedFields.length === 0) {
        return album;
      }

      const updatedAlbum = await this.albums.update(
        albumId,
        {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          updatedAt: this.clock(),
        },
        tx,
      );

      await this.enqueueEvent(
        tx,
        ALBUM_EVENT_TYPES.UPDATED,
        {
          albumId: updatedAlbum.id,
          ownerId: updatedAlbum.ownerId,
          changedFields,
          updatedAt: updatedAlbum.updatedAt.toISOString(),
        },
        updatedAlbum.updatedAt,
        context.correlationId,
      );

      return updatedAlbum;
    });

    this.log.debug('Album updated', { albumId, ownerId: callerId });
    return toAlbumDto(updated);
  }

  async deleteAlbum(
    albumId: string,
    callerId: string,
    context: EventContext = {},
  ): Promise<void> {
    await this.transact(async (tx) => {
      await this.lockOwnedAlbum(albumId, callerId, tx);
      const deletedAt = this.clock();

      // Remove membership first, then soft-delete the album and enqueue the
      // single album.deleted event atomically. No per-media removal events are
      // emitted for album deletion; consumers use album.deleted for cleanup.
      await this.albumMedia.removeAllForAlbum(albumId, tx);
      const deleted = await this.albums.softDelete(albumId, deletedAt, tx);

      await this.enqueueEvent(
        tx,
        ALBUM_EVENT_TYPES.DELETED,
        {
          albumId: deleted.id,
          ownerId: deleted.ownerId,
          deletedAt: deleted.deletedAt!.toISOString(),
        },
        deleted.deletedAt!,
        context.correlationId,
      );
    });

    this.log.debug('Album deleted', { albumId, ownerId: callerId });
  }

  async listAlbumMedia(
    albumId: string,
    callerId: string,
    input: ListAlbumMediaInput,
  ): Promise<PaginatedResult<AlbumMediaDto>> {
    const album = await this.albums.findActiveById(albumId);
    if (!album) {
      throw Errors.notFound('Album not found.');
    }
    assertOwner(album, callerId);

    const skip = (input.page - 1) * input.pageSize;
    const { items, total } = await this.albumMedia.listByAlbum(albumId, {
      skip,
      take: input.pageSize,
    });

    return {
      data: items.map(toAlbumMediaDto),
      meta: buildPaginationMeta(input.page, input.pageSize, total),
    };
  }

  async addAlbumMedia(input: {
    albumId: string;
    callerId: string;
    mediaId: string;
    bearerToken: string;
    requestId?: string;
    context?: EventContext;
  }): Promise<AlbumMediaDto> {
    // Fail fast on album existence/ownership before making an outbound call.
    const visibleAlbum = await this.albums.findActiveById(input.albumId);
    if (!visibleAlbum) {
      throw Errors.notFound('Album not found.');
    }
    assertOwner(visibleAlbum, input.callerId);

    const media = await this.mediaClient.getMediaItem({
      mediaId: input.mediaId,
      bearerToken: input.bearerToken,
      requestId: input.requestId,
    });

    if (media.mediaId !== input.mediaId) {
      throw Errors.serviceUnavailable('Media Service returned an invalid response.');
    }
    if (media.ownerId !== input.callerId) {
      throw Errors.forbidden('You do not have permission to attach this media item.');
    }
    if (media.status === 'FAILED') {
      throw Errors.conflict('Media item failed processing and cannot be added to an album.');
    }
    if (!(ATTACHABLE_MEDIA_STATUSES as readonly string[]).includes(media.status)) {
      throw Errors.serviceUnavailable('Media Service returned an unsupported media status.');
    }

    try {
      const membership = await this.transact(
        async (tx) => {
          // Never call Media Service while holding a database transaction. Lock
          // order: per-media advisory lock first, then parent album row lock.
          await this.albumMedia.lockMedia(input.mediaId, tx);

          if (await this.processedEvents.hasDeletionTombstone(input.mediaId, tx)) {
            throw Errors.conflict(
              'Media item has been deleted and cannot be added to an album.',
            );
          }

          await this.lockOwnedAlbum(input.albumId, input.callerId, tx);

          const existing = await this.albumMedia.findByAlbumAndMedia(
            input.albumId,
            input.mediaId,
            tx,
          );
          if (existing) {
            throw Errors.conflict('Media item is already in this album.');
          }

          const position = await this.albumMedia.nextPosition(input.albumId, tx);
          const addedAt = this.clock();

          let inserted: AlbumMedia;
          try {
            inserted = await this.albumMedia.insert(
              {
                albumId: input.albumId,
                mediaId: input.mediaId,
                position,
                addedAt,
              },
              tx,
            );
          } catch (error) {
            if (isAlbumMediaDuplicateViolation(error)) {
              throw Errors.conflict('Media item is already in this album.');
            }
            throw error;
          }

          await this.enqueueEvent(
            tx,
            ALBUM_EVENT_TYPES.MEDIA_ADDED,
            {
              albumId: inserted.albumId,
              mediaId: inserted.mediaId,
              ownerId: input.callerId,
              position: inserted.position,
              addedAt: inserted.addedAt.toISOString(),
            },
            inserted.addedAt,
            input.context?.correlationId,
          );

          return inserted;
        },
        { isolationLevel: 'ReadCommitted' },
      );

      this.log.debug('Album media added', {
        albumId: membership.albumId,
        mediaId: membership.mediaId,
        ownerId: input.callerId,
        position: membership.position,
      });
      return toAlbumMediaDto(membership);
    } catch (error) {
      if (isAlbumMediaDuplicateViolation(error)) {
        throw Errors.conflict('Media item is already in this album.');
      }
      throw error;
    }
  }

  async removeAlbumMedia(input: {
    albumId: string;
    callerId: string;
    mediaId: string;
    context?: EventContext;
  }): Promise<void> {
    await this.transact(async (tx) => {
      await this.lockOwnedAlbum(input.albumId, input.callerId, tx);

      const existing = await this.albumMedia.findByAlbumAndMedia(
        input.albumId,
        input.mediaId,
        tx,
      );
      if (!existing) {
        throw Errors.notFound('Media item is not in this album.');
      }

      const removedAt = this.clock();
      await this.albumMedia.removeMembership(input.albumId, input.mediaId, tx);

      // Keep the remaining authoritative order contiguous. Relative ordering
      // is unchanged; only positions are renumbered after the removal.
      const remaining = await this.albumMedia.findAllByAlbum(input.albumId, tx);
      if (remaining.length > 0) {
        await this.albumMedia.replacePositions(
          input.albumId,
          remaining.map((entry) => entry.mediaId),
          tx,
        );
      }

      await this.enqueueEvent(
        tx,
        ALBUM_EVENT_TYPES.MEDIA_REMOVED,
        {
          albumId: input.albumId,
          mediaId: input.mediaId,
          ownerId: input.callerId,
          removedAt: removedAt.toISOString(),
        },
        removedAt,
        input.context?.correlationId,
      );
    });

    this.log.debug('Album media removed', {
      albumId: input.albumId,
      mediaId: input.mediaId,
      ownerId: input.callerId,
    });
  }

  async reorderAlbumMedia(input: {
    albumId: string;
    callerId: string;
    orderedMediaIds: string[];
    context?: EventContext;
  }): Promise<ReorderResult> {
    const result = await this.transact(async (tx) => {
      await this.lockOwnedAlbum(input.albumId, input.callerId, tx);

      if (new Set(input.orderedMediaIds).size !== input.orderedMediaIds.length) {
        throw Errors.validation([
          {
            field: 'orderedMediaIds',
            message: 'orderedMediaIds must not contain duplicate media IDs',
          },
        ]);
      }

      const existing = await this.albumMedia.findAllByAlbum(input.albumId, tx);
      const currentIds = existing.map((entry) => entry.mediaId);
      const requestedSet = new Set(input.orderedMediaIds);
      const matchesMembership =
        currentIds.length === input.orderedMediaIds.length &&
        currentIds.every((mediaId) => requestedSet.has(mediaId));

      if (!matchesMembership) {
        throw Errors.conflict(
          'orderedMediaIds must contain every media item currently in the album exactly once.',
        );
      }

      const reorderedAt = this.clock();
      await this.albumMedia.replacePositions(input.albumId, input.orderedMediaIds, tx);

      await this.enqueueEvent(
        tx,
        ALBUM_EVENT_TYPES.MEDIA_REORDERED,
        {
          albumId: input.albumId,
          ownerId: input.callerId,
          orderedMediaIds: input.orderedMediaIds,
          reorderedAt: reorderedAt.toISOString(),
        },
        reorderedAt,
        input.context?.correlationId,
      );

      return {
        albumId: input.albumId,
        orderedMediaIds: input.orderedMediaIds,
        reorderedAt: reorderedAt.toISOString(),
      };
    });

    this.log.debug('Album media reordered', {
      albumId: input.albumId,
      ownerId: input.callerId,
      count: input.orderedMediaIds.length,
    });
    return result;
  }

  private async lockOwnedAlbum(
    albumId: string,
    callerId: string,
    tx: Prisma.TransactionClient,
  ): Promise<Album> {
    const album = await this.albums.findActiveByIdForUpdate(albumId, tx);
    if (!album) {
      throw Errors.notFound('Album not found.');
    }
    assertOwner(album, callerId);
    return album;
  }

  private async enqueueEvent(
    tx: Prisma.TransactionClient,
    eventType: AlbumEventType,
    payload: Record<string, unknown>,
    occurredAt: Date,
    correlationId?: string,
  ): Promise<void> {
    await this.outbox.enqueue(
      {
        eventId: this.generateEventId(),
        eventType,
        eventVersion: 1,
        correlationId: correlationId ?? null,
        occurredAt,
        payload: payload as Prisma.InputJsonValue,
      },
      tx,
    );
  }
}

export const albumService = new AlbumService();

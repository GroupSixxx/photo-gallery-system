import type { Prisma } from '@prisma/client';
import {
  parseMediaEventMessage,
  type MediaDeletedEvent,
} from '../events/media-events.schema';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { albumMediaRepository } from '../repositories/album-media.repository';
import { processedMediaEventRepository } from '../repositories/processed-media-event.repository';
import { isProcessedMediaEventDuplicateViolation } from '../utils/prisma-errors';

export type MediaEventDecision =
  | { action: 'ack'; status: 'applied' | 'duplicate' | 'ignored' }
  | { action: 'retry'; reasonCode: string }
  | { action: 'dlq'; reasonCode: string };

type TransactionRunner = <T>(
  callback: (tx: Prisma.TransactionClient) => Promise<T>,
) => Promise<T>;

type ProcessedEventsRepository = Pick<typeof processedMediaEventRepository, 'record'>;
type AlbumMediaRepository = Pick<
  typeof albumMediaRepository,
  | 'lockAlbumsContainingMedia'
  | 'removeAllForMedia'
  | 'findAllByAlbum'
  | 'replacePositions'
>;
type LogSink = Pick<typeof logger, 'debug' | 'info' | 'warn' | 'error'>;

export interface MediaEventsServiceDependencies {
  transact?: TransactionRunner;
  processedEvents?: ProcessedEventsRepository;
  albumMedia?: AlbumMediaRepository;
  log?: LogSink;
}

const defaultTransact: TransactionRunner = (callback) => prisma.$transaction(callback);

/**
 * Applies Media Service domain events to Album-owned membership references.
 *
 * `media.deleted` removes every membership row referencing the deleted media
 * id across all albums, compacts affected album positions, and records the
 * event in `processed_media_events` in the same transaction. Cleanup never
 * emits `album.media_removed` (media deletion is already announced by Media
 * Service, and album event consumers only need Album-originated membership
 * changes). Redelivery is idempotent through the eventId primary key.
 */
export class MediaEventsService {
  private readonly transact: TransactionRunner;
  private readonly processedEvents: ProcessedEventsRepository;
  private readonly albumMedia: AlbumMediaRepository;
  private readonly log: LogSink;

  constructor(dependencies: MediaEventsServiceDependencies = {}) {
    this.transact = dependencies.transact ?? defaultTransact;
    this.processedEvents = dependencies.processedEvents ?? processedMediaEventRepository;
    this.albumMedia = dependencies.albumMedia ?? albumMediaRepository;
    this.log = dependencies.log ?? logger;
  }

  async ingestEvent(
    rawBody: Buffer,
    retryCount: number,
    maxRetries: number,
  ): Promise<MediaEventDecision> {
    const parsed = parseMediaEventMessage(rawBody);

    if (parsed.kind === 'invalid') {
      this.log.warn('Rejecting invalid Media event message', {
        reasonCode: parsed.reasonCode,
        retryCount,
      });
      return { action: 'dlq', reasonCode: parsed.reasonCode };
    }

    if (parsed.kind === 'ignored') {
      this.log.info('Ignoring unsupported Media event', {
        eventId: parsed.eventId,
        eventType: parsed.eventType,
      });
      return { action: 'ack', status: 'ignored' };
    }

    try {
      const status = await this.applyDeletedEvent(parsed.event);
      this.log.debug('Processed Media event', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        status,
      });
      return { action: 'ack', status };
    } catch (error) {
      this.log.error('Failed to apply Media event cleanup', {
        eventId: parsed.event.eventId,
        eventType: parsed.event.eventType,
        retryCount,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      if (retryCount >= maxRetries) {
        return { action: 'dlq', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' };
      }
      return { action: 'retry', reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR' };
    }
  }

  private async applyDeletedEvent(event: MediaDeletedEvent): Promise<'applied' | 'duplicate'> {
    try {
      return await this.transact(async (tx) => {
        const inserted = await this.processedEvents.record(
          {
            eventId: event.eventId,
            eventType: event.eventType,
            eventVersion: event.version,
            mediaId: event.data.mediaId,
          },
          tx,
        );
        if (!inserted) {
          return 'duplicate';
        }

        const affectedAlbumIds = await this.albumMedia.lockAlbumsContainingMedia(
          event.data.mediaId,
          tx,
        );
        await this.albumMedia.removeAllForMedia(event.data.mediaId, tx);

        for (const albumId of affectedAlbumIds) {
          const remaining = await this.albumMedia.findAllByAlbum(albumId, tx);
          if (remaining.length > 0) {
            await this.albumMedia.replacePositions(
              albumId,
              remaining.map((entry) => entry.mediaId),
              tx,
            );
          }
        }

        return 'applied';
      });
    } catch (error) {
      if (isProcessedMediaEventDuplicateViolation(error)) {
        return 'duplicate';
      }
      throw error;
    }
  }
}

export const mediaEventsService = new MediaEventsService();

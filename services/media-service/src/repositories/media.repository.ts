import { Prisma, type MediaItem, type MediaStatus, type MediaVariant } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { MEDIA_EVENT_TYPES } from '../events/types';

export type MediaItemWithVariants = MediaItem & {
  variants: MediaVariant[];
};

export interface CreateMediaWithOutboxInput {
  id: string;
  ownerId: string;
  originAlbumId: string | null;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  checksumSha256: string;
  originalObjectKey: string;
  processingRequestId: string;
  uploadedEventId: string;
  requestedVariants: string[];
  occurredAt: Date;
  correlationId?: string;
}

export interface RecordCompletedProcessingInput {
  mediaId: string;
  processingRequestId: string;
  completedEventId: string;
  occurredAt: Date;
  correlationId?: string;
  variants: Array<{
    variant: string;
    objectKey: string;
    mimeType: string;
    width: number;
    height: number;
    sizeBytes: number;
  }>;
}

export interface RecordFailedProcessingInput {
  mediaId: string;
  processingRequestId: string;
  failedEventId: string;
  occurredAt: Date;
  correlationId?: string;
  errorCode: string;
  retryable: boolean;
}

export type CallbackOutcome =
  | { kind: 'recorded'; status: MediaStatus }
  | { kind: 'already_processed'; status: MediaStatus }
  | { kind: 'not_found' }
  | { kind: 'deleted' };

export interface MediaRepository {
  createWithOutbox(input: CreateMediaWithOutboxInput): Promise<MediaItemWithVariants>;
  findActiveById(mediaId: string): Promise<MediaItemWithVariants | null>;
  findByIdIncludingDeleted(mediaId: string): Promise<MediaItemWithVariants | null>;
  updateOriginalFilename(
    mediaId: string,
    originalFilename: string,
  ): Promise<MediaItemWithVariants | null>;
  listActiveByOwner(input: {
    ownerId: string;
    status?: MediaStatus;
    skip: number;
    take: number;
  }): Promise<{ items: MediaItemWithVariants[]; total: number }>;
  softDeleteWithOutbox(input: {
    mediaId: string;
    deletedEventId: string;
    deletedAt: Date;
    correlationId?: string;
  }): Promise<MediaItemWithVariants | null>;
  recordAnalyticsEvent?(input: {
    eventId: string;
    eventType: 'media.viewed' | 'media.downloaded';
    correlationId?: string;
    occurredAt: Date;
    payload: {
      mediaId: string;
      ownerId: string;
      viewerId: string | null;
      occurredAt: string;
    };
  }): Promise<void>;
  recordCompletedProcessing(input: RecordCompletedProcessingInput): Promise<CallbackOutcome>;
  recordFailedProcessing(input: RecordFailedProcessingInput): Promise<CallbackOutcome>;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}

export const mediaRepository: MediaRepository = {
  async createWithOutbox(input): Promise<MediaItemWithVariants> {
    const occurredIso = input.occurredAt.toISOString();

    return prisma.$transaction(async (tx) => {
      const created = await tx.mediaItem.create({
        data: {
          id: input.id,
          ownerId: input.ownerId,
          originAlbumId: input.originAlbumId,
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          width: input.width,
          height: input.height,
          checksumSha256: input.checksumSha256,
          originalObjectKey: input.originalObjectKey,
          status: 'PENDING',
          processingRequestId: input.processingRequestId,
        },
        include: { variants: true },
      });

      await tx.mediaOutboxEvent.create({
        data: {
          eventId: input.uploadedEventId,
          eventType: MEDIA_EVENT_TYPES.UPLOADED,
          eventVersion: 1,
          correlationId: input.correlationId ?? null,
          occurredAt: input.occurredAt,
          payload: {
            mediaId: input.id,
            ownerId: input.ownerId,
            originAlbumId: input.originAlbumId,
            mimeType: input.mimeType,
            sizeBytes: input.sizeBytes,
            uploadedAt: occurredIso,
          },
        },
      });

      await tx.mediaOutboxEvent.create({
        data: {
          eventId: input.processingRequestId,
          eventType: MEDIA_EVENT_TYPES.PROCESSING_REQUESTED,
          eventVersion: 1,
          correlationId: input.correlationId ?? null,
          occurredAt: input.occurredAt,
          payload: {
            mediaId: input.id,
            ownerId: input.ownerId,
            originalObjectKey: input.originalObjectKey,
            requestedVariants: input.requestedVariants,
            requestedAt: occurredIso,
          },
        },
      });

      return created;
    });
  },

  async findActiveById(mediaId: string): Promise<MediaItemWithVariants | null> {
    return prisma.mediaItem.findFirst({
      where: { id: mediaId, deletedAt: null },
      include: { variants: true },
    });
  },

  async findByIdIncludingDeleted(mediaId: string): Promise<MediaItemWithVariants | null> {
    return prisma.mediaItem.findUnique({
      where: { id: mediaId },
      include: { variants: true },
    });
  },

  async updateOriginalFilename(
    mediaId: string,
    originalFilename: string,
  ): Promise<MediaItemWithVariants | null> {
    const existing = await prisma.mediaItem.findFirst({
      where: { id: mediaId, deletedAt: null },
    });
    if (!existing) {
      return null;
    }
    return prisma.mediaItem.update({
      where: { id: mediaId },
      data: { originalFilename },
      include: { variants: true },
    });
  },

  async listActiveByOwner({ ownerId, status, skip, take }) {
    const where: Prisma.MediaItemWhereInput = {
      ownerId,
      deletedAt: null,
      ...(status ? { status } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.mediaItem.findMany({
        where,
        include: { variants: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      prisma.mediaItem.count({ where }),
    ]);

    return { items, total };
  },

  async softDeleteWithOutbox({ mediaId, deletedEventId, deletedAt, correlationId }) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.mediaItem.findFirst({
        where: { id: mediaId, deletedAt: null },
        include: { variants: true },
      });
      if (!existing) {
        return null;
      }

      const updated = await tx.mediaItem.update({
        where: { id: mediaId },
        data: { deletedAt },
        include: { variants: true },
      });

      await tx.mediaOutboxEvent.create({
        data: {
          eventId: deletedEventId,
          eventType: MEDIA_EVENT_TYPES.DELETED,
          eventVersion: 1,
          correlationId: correlationId ?? null,
          occurredAt: deletedAt,
          payload: {
            mediaId: existing.id,
            ownerId: existing.ownerId,
            deletedAt: deletedAt.toISOString(),
          },
        },
      });

      return updated;
    });
  },

  async recordAnalyticsEvent(input): Promise<void> {
    await prisma.mediaOutboxEvent.create({
      data: {
        eventId: input.eventId,
        eventType: input.eventType,
        eventVersion: 1,
        correlationId: input.correlationId ?? null,
        occurredAt: input.occurredAt,
        payload: input.payload,
      },
    });
  },

  async recordCompletedProcessing(input): Promise<CallbackOutcome> {
    try {
      return await prisma.$transaction(async (tx) => {
        const media = await tx.mediaItem.findUnique({
          where: { id: input.mediaId },
        });
        if (!media) {
          return { kind: 'not_found' };
        }
        if (media.deletedAt) {
          return { kind: 'deleted' };
        }

        const existingCallback = await tx.mediaProcessingCallback.findUnique({
          where: { processingRequestId: input.processingRequestId },
        });
        if (existingCallback) {
          return { kind: 'already_processed', status: media.status };
        }

        await tx.mediaProcessingCallback.create({
          data: {
            processingRequestId: input.processingRequestId,
            mediaId: input.mediaId,
            outcome: 'COMPLETED',
          },
        });

        for (const variant of input.variants) {
          await tx.mediaVariant.upsert({
            where: {
              mediaId_variant: {
                mediaId: input.mediaId,
                variant: variant.variant,
              },
            },
            create: {
              mediaId: input.mediaId,
              variant: variant.variant,
              objectKey: variant.objectKey,
              mimeType: variant.mimeType,
              width: variant.width,
              height: variant.height,
              sizeBytes: variant.sizeBytes,
            },
            update: {
              objectKey: variant.objectKey,
              mimeType: variant.mimeType,
              width: variant.width,
              height: variant.height,
              sizeBytes: variant.sizeBytes,
            },
          });
        }

        await tx.mediaItem.update({
          where: { id: input.mediaId },
          data: {
            status: 'READY',
            errorCode: null,
            processedAt: input.occurredAt,
          },
        });

        await tx.mediaOutboxEvent.create({
          data: {
            eventId: input.completedEventId,
            eventType: MEDIA_EVENT_TYPES.PROCESSING_COMPLETED,
            eventVersion: 1,
            correlationId: input.correlationId ?? null,
            occurredAt: input.occurredAt,
            payload: {
              processingRequestId: input.processingRequestId,
              mediaId: media.id,
              ownerId: media.ownerId,
              variants: input.variants,
              completedAt: input.occurredAt.toISOString(),
            },
          },
        });

        return { kind: 'recorded', status: 'READY' };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const media = await prisma.mediaItem.findUnique({ where: { id: input.mediaId } });
        return { kind: 'already_processed', status: media?.status ?? 'READY' };
      }
      throw error;
    }
  },

  async recordFailedProcessing(input): Promise<CallbackOutcome> {
    try {
      return await prisma.$transaction(async (tx) => {
        const media = await tx.mediaItem.findUnique({
          where: { id: input.mediaId },
        });
        if (!media) {
          return { kind: 'not_found' };
        }
        if (media.deletedAt) {
          return { kind: 'deleted' };
        }

        const existingCallback = await tx.mediaProcessingCallback.findUnique({
          where: { processingRequestId: input.processingRequestId },
        });
        if (existingCallback) {
          return { kind: 'already_processed', status: media.status };
        }

        await tx.mediaProcessingCallback.create({
          data: {
            processingRequestId: input.processingRequestId,
            mediaId: input.mediaId,
            outcome: 'FAILED',
          },
        });

        await tx.mediaItem.update({
          where: { id: input.mediaId },
          data: {
            status: 'FAILED',
            errorCode: input.errorCode,
            processedAt: input.occurredAt,
          },
        });

        await tx.mediaOutboxEvent.create({
          data: {
            eventId: input.failedEventId,
            eventType: MEDIA_EVENT_TYPES.PROCESSING_FAILED,
            eventVersion: 1,
            correlationId: input.correlationId ?? null,
            occurredAt: input.occurredAt,
            payload: {
              processingRequestId: input.processingRequestId,
              mediaId: media.id,
              ownerId: media.ownerId,
              errorCode: input.errorCode,
              retryable: input.retryable,
              failedAt: input.occurredAt.toISOString(),
            },
          },
        });

        return { kind: 'recorded', status: 'FAILED' };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const media = await prisma.mediaItem.findUnique({ where: { id: input.mediaId } });
        return { kind: 'already_processed', status: media?.status ?? 'FAILED' };
      }
      throw error;
    }
  },
};

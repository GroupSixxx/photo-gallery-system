import { createHash, randomUUID } from 'node:crypto';
import type { MediaStatus } from '@prisma/client';
import { config } from '../config';
import { albumAccessClient, type AlbumAccessClient } from '../clients/album-access.client';
import { sharingAccessClient, type SharingAccessClient } from '../clients/sharing-access.client';
import { logger } from '../lib/logger';
import { mediaStorage, type MediaStorage, type StoredObjectStream } from '../lib/minio';
import {
  mediaRepository,
  type MediaItemWithVariants,
  type MediaRepository,
} from '../repositories/media.repository';
import { Errors } from '../utils/errors';
import { validateImageBuffer } from '../utils/image-validator';
import {
  ALLOWED_VARIANTS,
  buildOriginalObjectKey,
  sanitizeDisplayFilename,
  type MediaVariantName,
} from '../utils/object-keys';
import type { ProcessingResultInput } from '../validators/media.validators';

export type MediaPermission = 'VIEW' | 'COMMENT' | 'EDIT';

export interface MediaVariantDto {
  variant: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface MediaItemDto {
  mediaId: string;
  ownerId: string;
  originAlbumId: string | null;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  status: MediaStatus;
  errorCode: string | null;
  variants: MediaVariantDto[];
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  effectivePermission?: MediaPermission;
}

export function toMediaItemDto(
  item: MediaItemWithVariants,
  effectivePermission?: MediaPermission,
): MediaItemDto {
  return {
    mediaId: item.id,
    ownerId: item.ownerId,
    originAlbumId: item.originAlbumId,
    originalFilename: item.originalFilename,
    mimeType: item.mimeType,
    sizeBytes: item.sizeBytes,
    width: item.width,
    height: item.height,
    status: item.status,
    errorCode: item.errorCode,
    variants: item.variants.map((variant) => ({
      variant: variant.variant,
      mimeType: variant.mimeType,
      width: variant.width,
      height: variant.height,
      sizeBytes: variant.sizeBytes,
    })),
    processedAt: item.processedAt ? item.processedAt.toISOString() : null,
    createdAt: item.createdAt.toISOString(),
    updatedAt: item.updatedAt.toISOString(),
    ...(effectivePermission !== undefined ? { effectivePermission } : {}),
  };
}

export interface MediaServiceDependencies {
  repository?: MediaRepository;
  storage?: MediaStorage;
  albumClient?: AlbumAccessClient;
  sharingClient?: SharingAccessClient;
  limits?: {
    maxBytes: number;
    maxWidth: number;
    maxHeight: number;
    maxPixels: number;
  };
}

export class MediaService {
  private readonly repository: MediaRepository;
  private readonly storage: MediaStorage;
  private readonly albumClient: AlbumAccessClient;
  private readonly sharingClient: SharingAccessClient;
  private readonly limits: {
    maxBytes: number;
    maxWidth: number;
    maxHeight: number;
    maxPixels: number;
  };

  constructor(deps: MediaServiceDependencies = {}) {
    this.repository = deps.repository ?? mediaRepository;
    this.storage = deps.storage ?? mediaStorage;
    this.albumClient = deps.albumClient ?? albumAccessClient;
    this.sharingClient = deps.sharingClient ?? sharingAccessClient;
    this.limits = deps.limits ?? {
      maxBytes: config.MAX_UPLOAD_BYTES,
      maxWidth: config.MAX_IMAGE_WIDTH,
      maxHeight: config.MAX_IMAGE_HEIGHT,
      maxPixels: config.MAX_IMAGE_PIXELS,
    };
  }

  async uploadMedia(input: {
    ownerId: string;
    bearerToken: string;
    requestId?: string;
    originAlbumId?: string;
    fileBuffer: Buffer;
    rawFilename: string;
  }): Promise<MediaItemDto> {
    const validated = validateImageBuffer(input.fileBuffer, this.limits);

    if (input.originAlbumId) {
      await this.albumClient.assertCanReferenceOriginAlbum({
        albumId: input.originAlbumId,
        bearerToken: input.bearerToken,
        requestId: input.requestId,
      });
    }

    const mediaId = randomUUID();
    const originalObjectKey = buildOriginalObjectKey(input.ownerId, mediaId, validated.extension);
    const originalFilename = sanitizeDisplayFilename(input.rawFilename);
    const checksumSha256 = createHash('sha256').update(input.fileBuffer).digest('hex');

    try {
      await this.storage.putObject({
        key: originalObjectKey,
        body: input.fileBuffer,
        contentType: validated.mimeType,
        metadata: {
          'media-id': mediaId,
          'owner-id': input.ownerId,
        },
      });
    } catch (error) {
      logger.error('MinIO upload failed', {
        requestId: input.requestId,
        mediaId,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      throw Errors.storageError();
    }

    try {
      const created = await this.repository.createWithOutbox({
        id: mediaId,
        ownerId: input.ownerId,
        originAlbumId: input.originAlbumId ?? null,
        originalFilename,
        mimeType: validated.mimeType,
        sizeBytes: input.fileBuffer.length,
        width: validated.width,
        height: validated.height,
        checksumSha256,
        originalObjectKey,
        processingRequestId: randomUUID(),
        uploadedEventId: randomUUID(),
        requestedVariants: [...ALLOWED_VARIANTS],
        occurredAt: new Date(),
        correlationId: input.requestId,
      });

      return toMediaItemDto(created);
    } catch (error) {
      // Compensate by removing the orphaned MinIO object if DB write fails.
      try {
        await this.storage.deleteObject(originalObjectKey);
      } catch (cleanupError) {
        logger.error('Failed to clean up orphan MinIO object after DB error', {
          requestId: input.requestId,
          mediaId,
          objectKey: originalObjectKey,
          reason: cleanupError instanceof Error ? cleanupError.message : 'unknown',
        });
      }
      throw error;
    }
  }

  async listOwnMedia(input: {
    ownerId: string;
    page: number;
    limit: number;
    status?: MediaStatus;
  }): Promise<{
    data: MediaItemDto[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const skip = (input.page - 1) * input.limit;
    const { items, total } = await this.repository.listActiveByOwner({
      ownerId: input.ownerId,
      status: input.status,
      skip,
      take: input.limit,
    });

    return {
      data: items.map((item) => toMediaItemDto(item)),
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / input.limit),
      },
    };
  }

  private async checkMediaShare(
    input: {
      mediaId: string;
      actorUserId?: string | null;
      bearerToken?: string;
      shareToken?: string;
      requestId?: string;
    },
    requiredPermission: MediaPermission,
  ): Promise<{ allowed: boolean; effectivePermission: MediaPermission | null }> {
    if (this.sharingClient.checkMediaAccess) {
      return this.sharingClient.checkMediaAccess({ ...input, requiredPermission });
    }
    if (requiredPermission !== 'VIEW') {
      return { allowed: false, effectivePermission: null };
    }
    const allowed = this.sharingClient.canViewMedia
      ? await this.sharingClient.canViewMedia(input)
      : false;
    return { allowed, effectivePermission: allowed ? 'VIEW' : null };
  }

  private async checkAlbumShare(
    input: {
      albumId: string;
      actorUserId?: string | null;
      bearerToken?: string;
      shareToken?: string;
      requestId?: string;
    },
    requiredPermission: MediaPermission,
  ): Promise<{ allowed: boolean; effectivePermission: MediaPermission | null }> {
    if (this.sharingClient.checkAlbumAccess) {
      return this.sharingClient.checkAlbumAccess({ ...input, requiredPermission });
    }
    if (requiredPermission !== 'VIEW') {
      return { allowed: false, effectivePermission: null };
    }
    const allowed = this.sharingClient.canViewAlbum
      ? await this.sharingClient.canViewAlbum(input)
      : false;
    return { allowed, effectivePermission: allowed ? 'VIEW' : null };
  }

  private async resolveMediaAccess(input: {
    mediaId: string;
    callerId: string | null;
    bearerToken?: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
  }): Promise<{ item: MediaItemWithVariants; effectivePermission: MediaPermission }> {
    if (!input.callerId && !input.shareToken) {
      throw Errors.unauthenticated();
    }

    const item = await this.repository.findActiveById(input.mediaId);
    if (!item) {
      throw Errors.notFound();
    }

    if (input.callerId && item.ownerId === input.callerId) {
      return { item, effectivePermission: 'EDIT' };
    }

    let access = await this.checkMediaShare(
      {
        mediaId: item.id,
        actorUserId: input.callerId,
        bearerToken: input.bearerToken,
        shareToken: input.shareToken,
        requestId: input.requestId,
      },
      'VIEW',
    );

    if (!access.allowed && input.shareAlbumId) {
      const [albumAccess, membership] = await Promise.all([
        this.checkAlbumShare(
          {
            albumId: input.shareAlbumId,
            actorUserId: input.callerId,
            bearerToken: input.bearerToken,
            shareToken: input.shareToken,
            requestId: input.requestId,
          },
          'VIEW',
        ),
        this.albumClient.getAlbumMediaMembership
          ? this.albumClient.getAlbumMediaMembership({
              albumId: input.shareAlbumId,
              mediaId: item.id,
              requestId: input.requestId,
            })
          : this.albumClient
              .isMediaInAlbum({
                albumId: input.shareAlbumId,
                mediaId: item.id,
                requestId: input.requestId,
              })
              .then((exists) => ({ exists, ownerId: null })),
      ]);

      const isAlbumOwner =
        Boolean(input.callerId) &&
        membership.ownerId !== null &&
        membership.ownerId.toLowerCase() === input.callerId!.toLowerCase();

      if (membership.exists && isAlbumOwner) {
        access = {
          allowed: true,
          effectivePermission: 'VIEW',
        };
      } else if (albumAccess.allowed && membership.exists) {
        access = {
          allowed: true,
          effectivePermission: albumAccess.effectivePermission ?? 'VIEW',
        };
      }
    }

    if (!access.allowed) {
      throw input.callerId ? Errors.forbidden() : Errors.unauthenticated();
    }

    return {
      item,
      effectivePermission: access.effectivePermission ?? 'VIEW',
    };
  }

  async getAuthorizedMedia(input: {
    mediaId: string;
    callerId: string | null;
    bearerToken?: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
  }): Promise<MediaItemWithVariants> {
    const { item } = await this.resolveMediaAccess(input);
    return item;
  }

  async getMediaMetadata(input: {
    mediaId: string;
    callerId: string | null;
    bearerToken?: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
  }): Promise<MediaItemDto> {
    const { item, effectivePermission } = await this.resolveMediaAccess(input);
    await this.emitAnalyticsEvent('media.viewed', item, input.callerId, input.requestId);
    return toMediaItemDto(item, effectivePermission);
  }

  async updateMediaMetadata(input: {
    mediaId: string;
    callerId: string;
    bearerToken?: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
    originalFilename: string;
  }): Promise<MediaItemDto> {
    const existing = await this.repository.findActiveById(input.mediaId);
    if (!existing) {
      throw Errors.notFound();
    }

    let allowed = existing.ownerId === input.callerId;
    if (!allowed) {
      const directAccess = await this.checkMediaShare(
        {
          mediaId: existing.id,
          actorUserId: input.callerId,
          bearerToken: input.bearerToken,
          shareToken: input.shareToken,
          requestId: input.requestId,
        },
        'EDIT',
      );
      allowed = directAccess.allowed;

      if (!allowed && input.shareAlbumId) {
        const [albumAccess, inAlbum] = await Promise.all([
          this.checkAlbumShare(
            {
              albumId: input.shareAlbumId,
              actorUserId: input.callerId,
              bearerToken: input.bearerToken,
              shareToken: input.shareToken,
              requestId: input.requestId,
            },
            'EDIT',
          ),
          this.albumClient.isMediaInAlbum({
            albumId: input.shareAlbumId,
            mediaId: existing.id,
            requestId: input.requestId,
          }),
        ]);
        allowed = albumAccess.allowed && inAlbum;
      }
    }

    if (!allowed) {
      throw Errors.forbidden('You do not have permission to edit this media item.');
    }

    const sanitizedFilename = sanitizeDisplayFilename(input.originalFilename);
    const updated = await this.repository.updateOriginalFilename(
      existing.id,
      sanitizedFilename,
    );
    if (!updated) {
      throw Errors.notFound();
    }
    return toMediaItemDto(updated, 'EDIT');
  }

  private async emitAnalyticsEvent(
    eventType: 'media.viewed' | 'media.downloaded',
    item: MediaItemWithVariants,
    viewerId: string | null,
    requestId?: string,
  ): Promise<void> {
    if (!this.repository.recordAnalyticsEvent) return;
    const now = new Date();
    try {
      await this.repository.recordAnalyticsEvent({
        eventId: randomUUID(),
        eventType,
        correlationId: requestId,
        occurredAt: now,
        payload: {
          mediaId: item.id,
          ownerId: item.ownerId,
          viewerId,
          occurredAt: now.toISOString(),
        },
      });
    } catch (error) {
      logger.warn('Failed to enqueue media analytics event', {
        mediaId: item.id,
        eventType,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  async getMediaContent(input: {
    mediaId: string;
    callerId: string | null;
    bearerToken?: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
    variant?: MediaVariantName;
    download?: boolean;
    trackView?: boolean;
  }): Promise<{
    stream: StoredObjectStream;
    mimeType: string;
    contentLength: number;
    filename: string;
  }> {
    const { item } = await this.resolveMediaAccess(input);

    if (input.download) {
      await this.emitAnalyticsEvent('media.downloaded', item, input.callerId, input.requestId);
    } else if (input.trackView && input.variant !== 'thumbnail') {
      await this.emitAnalyticsEvent('media.viewed', item, input.callerId, input.requestId);
    }

    let objectKey = item.originalObjectKey;
    let mimeType = item.mimeType;
    let contentLength = item.sizeBytes;
    let filename = item.originalFilename;

    if (input.variant) {
      const found = item.variants.find((v) => v.variant === input.variant);
      if (!found) {
        throw Errors.notFound(`Requested variant "${input.variant}" is not available yet.`);
      }
      objectKey = found.objectKey;
      mimeType = found.mimeType;
      contentLength = found.sizeBytes;
      filename = `${input.variant}.webp`;
    }

    try {
      const stream = await this.storage.getObjectStream(objectKey);
      return {
        stream,
        mimeType,
        contentLength: stream.contentLength ?? contentLength,
        filename,
      };
    } catch (error) {
      logger.error('Failed to stream object from MinIO', {
        requestId: input.requestId,
        mediaId: item.id,
        objectKey,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      throw Errors.storageError();
    }
  }

  async deleteMedia(input: {
    mediaId: string;
    callerId: string;
    requestId?: string;
  }): Promise<void> {
    const existing = await this.repository.findActiveById(input.mediaId);
    if (!existing) {
      throw Errors.notFound();
    }
    if (existing.ownerId !== input.callerId) {
      throw Errors.forbidden();
    }

    const deleted = await this.repository.softDeleteWithOutbox({
      mediaId: existing.id,
      deletedEventId: randomUUID(),
      deletedAt: new Date(),
      correlationId: input.requestId,
    });
    if (!deleted) {
      throw Errors.notFound();
    }

    const keysToDelete = [
      deleted.originalObjectKey,
      ...deleted.variants.map((variant) => variant.objectKey),
    ];

    try {
      await this.storage.deleteObjects(keysToDelete);
    } catch (error) {
      // Metadata tombstone and media.deleted event are already committed.
      // Log for deferred cleanup reconciliation without failing the user delete.
      logger.error('Deferred MinIO object cleanup required after delete', {
        requestId: input.requestId,
        mediaId: deleted.id,
        objectCount: keysToDelete.length,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  async recordProcessingResult(input: {
    mediaId: string;
    payload: ProcessingResultInput;
    requestId?: string;
  }): Promise<{ status: MediaStatus; alreadyProcessed: boolean }> {
    const existing = await this.repository.findByIdIncludingDeleted(input.mediaId);
    if (!existing) {
      throw Errors.notFound();
    }
    if (existing.deletedAt) {
      return { status: existing.status, alreadyProcessed: true };
    }

    if (existing.processingRequestId && existing.processingRequestId !== input.payload.processingRequestId) {
      throw Errors.conflict('processingRequestId does not match the media item request.');
    }

    if (input.payload.status === 'COMPLETED') {
      const expectedPrefix = `variants/${existing.ownerId}/${existing.id}/`;
      for (const variant of input.payload.variants) {
        if (
          !variant.objectKey.startsWith(expectedPrefix) ||
          variant.objectKey.includes('..') ||
          variant.objectKey.includes('\\')
        ) {
          throw Errors.validation(
            [{ field: 'variants', message: 'Variant objectKey does not match expected prefix.' }],
            'Invalid variant objectKey.',
          );
        }
      }

      const occurredAt = input.payload.completedAt
        ? new Date(input.payload.completedAt)
        : new Date();

      const outcome = await this.repository.recordCompletedProcessing({
        mediaId: existing.id,
        processingRequestId: input.payload.processingRequestId,
        completedEventId: randomUUID(),
        occurredAt,
        correlationId: input.requestId,
        variants: input.payload.variants,
      });

      if (outcome.kind === 'not_found') {
        throw Errors.notFound();
      }
      return {
        status: outcome.kind === 'deleted' ? existing.status : outcome.status,
        alreadyProcessed: outcome.kind !== 'recorded',
      };
    }

    const occurredAt = input.payload.failedAt ? new Date(input.payload.failedAt) : new Date();
    const outcome = await this.repository.recordFailedProcessing({
      mediaId: existing.id,
      processingRequestId: input.payload.processingRequestId,
      failedEventId: randomUUID(),
      occurredAt,
      correlationId: input.requestId,
      errorCode: input.payload.errorCode,
      retryable: input.payload.retryable,
    });

    if (outcome.kind === 'not_found') {
      throw Errors.notFound();
    }
    return {
      status: outcome.kind === 'deleted' ? existing.status : outcome.status,
      alreadyProcessed: outcome.kind !== 'recorded',
    };
  }
}

export const mediaService = new MediaService();

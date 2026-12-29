import { z } from 'zod';

/**
 * Supported domain events (D-12 ownership split).
 * Auth-owned credential emails (`auth.user.registered`, `auth.user.password_reset`,
 * `auth.user.email_verified`) are intentionally NOT handled here to prevent duplication.
 */
const baseEnvelope = {
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.string().min(1),
  version: z.literal(1),
  correlationId: z.string().min(1).max(128).optional(),
};

export const mediaProcessingCompletedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('media.processing_completed'),
  data: z.object({
    processingRequestId: z.uuid().optional(),
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    variants: z.array(z.object({ variant: z.string().optional(), sizeBytes: z.number().int().min(0).optional() })).default([]),
    completedAt: z.iso.datetime({ offset: true }),
  }),
});

export const albumMediaAddedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('album.media_added'),
  data: z.object({
    albumId: z.uuid(),
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    position: z.number().int().min(0).optional(),
    addedAt: z.iso.datetime({ offset: true }),
  }),
});

export const mediaProcessingFailedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('media.processing_failed'),
  data: z.object({
    processingRequestId: z.uuid(),
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    errorCode: z.string().min(1).max(64),
    retryable: z.boolean().optional(),
    failedAt: z.iso.datetime({ offset: true }),
  }),
});

export const sharingCreatedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('sharing.created'),
  data: z.object({
    shareId: z.uuid(),
    resourceType: z.enum(['ALBUM', 'MEDIA']),
    resourceId: z.uuid(),
    ownerId: z.uuid(),
    recipientUserId: z.uuid().nullable(),
    permission: z.enum(['VIEW', 'COMMENT', 'EDIT']),
    isPublic: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
  }),
});

export const sharingRevokedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('sharing.revoked'),
  data: z.object({
    shareId: z.uuid(),
    resourceType: z.enum(['ALBUM', 'MEDIA']),
    resourceId: z.uuid(),
    ownerId: z.uuid().optional(),
    recipientUserId: z.uuid().nullable().optional(),
    revokedAt: z.iso.datetime({ offset: true }),
  }),
});

export const commentCreatedSchema = z.object({
  ...baseEnvelope,
  eventType: z.literal('comment.created'),
  data: z.object({
    commentId: z.uuid(),
    authorId: z.uuid(),
    targetType: z.enum(['ALBUM', 'MEDIA']),
    targetId: z.uuid(),
    targetOwnerId: z.uuid().optional(),
    createdAt: z.iso.datetime({ offset: true }),
  }),
});

export const supportedNotificationEventSchema = z.discriminatedUnion('eventType', [
  mediaProcessingCompletedSchema,
  mediaProcessingFailedSchema,
  albumMediaAddedSchema,
  sharingCreatedSchema,
  sharingRevokedSchema,
  commentCreatedSchema,
]);

export type SupportedNotificationEvent = z.infer<typeof supportedNotificationEventSchema>;

export interface NotificationIntent {
  sourceEventId: string;
  sourceEventType: string;
  correlationId?: string;
  recipientUserId: string;
  type: string;
  title: string;
  body: string;
}

/**
 * Translate a validated domain event into zero or one notification intent.
 * Self-notifications and public-only shares produce `null` (ignored cleanly).
 */
export function buildNotificationIntent(
  event: SupportedNotificationEvent,
): NotificationIntent | null {
  switch (event.eventType) {
    case 'media.processing_completed':
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.ownerId,
        type: 'MEDIA_READY',
        title: 'Your new photo is ready',
        body: 'Your uploaded photo has finished processing and is now ready to view, organize, and share in your gallery.',
      };

    case 'album.media_added':
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.ownerId,
        type: 'ALBUM_MEDIA_ADDED',
        title: 'New photo added to an album',
        body: 'A new photo has been added to your album. Open your albums to review or share the update.',
      };

    case 'media.processing_failed':
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.ownerId,
        type: 'MEDIA_PROCESSING_FAILED',
        title: 'Image processing failed',
        body: `Your uploaded image could not be processed (code: ${event.data.errorCode}). Please try uploading the image again.`,
      };

    case 'sharing.created':
      if (!event.data.recipientUserId || event.data.recipientUserId === event.data.ownerId) {
        return null;
      }
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.recipientUserId,
        type: 'SHARE_GRANTED',
        title: `A ${event.data.resourceType.toLowerCase()} was shared with you`,
        body: `You have been granted ${event.data.permission} access to a shared ${event.data.resourceType.toLowerCase()}.`,
      };

    case 'sharing.revoked':
      if (!event.data.recipientUserId || event.data.recipientUserId === event.data.ownerId) {
        return null;
      }
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.recipientUserId,
        type: 'SHARE_REVOKED',
        title: `Access to a shared ${event.data.resourceType.toLowerCase()} was revoked`,
        body: `Your access to a shared ${event.data.resourceType.toLowerCase()} has been removed.`,
      };

    case 'comment.created':
      if (!event.data.targetOwnerId || event.data.targetOwnerId === event.data.authorId) {
        return null;
      }
      return {
        sourceEventId: event.eventId,
        sourceEventType: event.eventType,
        correlationId: event.correlationId,
        recipientUserId: event.data.targetOwnerId,
        type: 'NEW_COMMENT',
        title: `New comment on your ${event.data.targetType.toLowerCase()}`,
        body: `Someone left a new comment on your ${event.data.targetType.toLowerCase()}. Open the gallery to read it.`,
      };
  }
}

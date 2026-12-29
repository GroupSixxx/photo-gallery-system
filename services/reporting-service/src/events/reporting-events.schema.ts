import { z } from 'zod';

const baseEnvelope = {
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.string().min(1),
  version: z.literal(1),
  correlationId: z.string().min(1).max(128).optional(),
};

export const reportingEventSchema = z.discriminatedUnion('eventType', [
  z.object({
    ...baseEnvelope,
    eventType: z.literal('auth.user.registered'),
    data: z.object({ userId: z.uuid(), registeredAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('album.created'),
    data: z.object({
      albumId: z.uuid(),
      ownerId: z.uuid(),
      purpose: z.string().min(1).max(32).default('OTHER'),
      createdAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('album.updated'),
    data: z.object({
      albumId: z.uuid(),
      ownerId: z.uuid(),
      purpose: z.string().min(1).max(32).optional(),
      updatedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('album.viewed'),
    data: z.object({
      albumId: z.uuid(),
      ownerId: z.uuid(),
      purpose: z.string().min(1).max(32).default('OTHER'),
      viewerId: z.uuid().nullable().optional(),
      viewedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.viewed'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      viewerId: z.uuid().nullable().optional(),
      occurredAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.downloaded'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      viewerId: z.uuid().nullable().optional(),
      occurredAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('album.deleted'),
    data: z.object({ albumId: z.uuid(), ownerId: z.uuid(), deletedAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.uploaded'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      mimeType: z.string().min(1).max(64),
      sizeBytes: z.number().int().min(0),
      uploadedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.processing_completed'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      variants: z.array(z.object({ sizeBytes: z.number().int().min(0) })).default([]),
      completedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.processing_failed'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      errorCode: z.string().min(1).max(64),
      failedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('media.deleted'),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      deletedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('comment.created'),
    data: z.object({ commentId: z.uuid(), authorId: z.uuid(), createdAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('comment.deleted'),
    data: z.object({ commentId: z.uuid(), authorId: z.uuid(), deletedAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('sharing.created'),
    data: z.object({ shareId: z.uuid(), ownerId: z.uuid(), createdAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('sharing.revoked'),
    data: z.object({
      shareId: z.uuid(),
      ownerId: z.uuid().optional(),
      revokedAt: z.iso.datetime({ offset: true }),
    }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('notification.sent'),
    data: z.object({ userId: z.uuid(), sentAt: z.iso.datetime({ offset: true }) }),
  }),
  z.object({
    ...baseEnvelope,
    eventType: z.literal('notification.failed'),
    data: z.object({ userId: z.uuid(), failedAt: z.iso.datetime({ offset: true }) }),
  }),
]);

export type ReportingDomainEvent = z.infer<typeof reportingEventSchema>;

export function toUtcDateBucket(isoTimestamp: string): string {
  return new Date(isoTimestamp).toISOString().slice(0, 10);
}

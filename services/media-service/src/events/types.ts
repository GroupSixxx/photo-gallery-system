export const MEDIA_EVENT_TYPES = {
  UPLOADED: 'media.uploaded',
  DELETED: 'media.deleted',
  VIEWED: 'media.viewed',
  DOWNLOADED: 'media.downloaded',
  PROCESSING_REQUESTED: 'media.processing_requested',
  PROCESSING_COMPLETED: 'media.processing_completed',
  PROCESSING_FAILED: 'media.processing_failed',
} as const;

export const EMITTABLE_MEDIA_EVENT_TYPES = [
  MEDIA_EVENT_TYPES.UPLOADED,
  MEDIA_EVENT_TYPES.DELETED,
  MEDIA_EVENT_TYPES.VIEWED,
  MEDIA_EVENT_TYPES.DOWNLOADED,
  MEDIA_EVENT_TYPES.PROCESSING_REQUESTED,
  MEDIA_EVENT_TYPES.PROCESSING_COMPLETED,
  MEDIA_EVENT_TYPES.PROCESSING_FAILED,
] as const;

export type MediaEventType = (typeof EMITTABLE_MEDIA_EVENT_TYPES)[number];

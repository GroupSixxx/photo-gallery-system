import { randomUUID } from 'node:crypto';
import type { ShareResourceType } from '@prisma/client';

export function buildAlbumDeletedEventBuffer(options: {
  eventId?: string;
  albumId?: string;
  ownerId?: string;
  deletedAt?: string;
  correlationId?: string;
} = {}): Buffer {
  return Buffer.from(
    JSON.stringify({
      eventId: options.eventId ?? randomUUID(),
      eventType: 'album.deleted',
      occurredAt: new Date().toISOString(),
      service: 'album-service',
      version: 1,
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      data: {
        albumId: options.albumId ?? randomUUID(),
        ownerId: options.ownerId ?? randomUUID(),
        deletedAt: options.deletedAt ?? new Date().toISOString(),
      },
    }),
    'utf8',
  );
}

export function buildMediaDeletedEventBuffer(options: {
  eventId?: string;
  mediaId?: string;
  ownerId?: string;
  deletedAt?: string;
  correlationId?: string;
} = {}): Buffer {
  return Buffer.from(
    JSON.stringify({
      eventId: options.eventId ?? randomUUID(),
      eventType: 'media.deleted',
      occurredAt: new Date().toISOString(),
      service: 'media-service',
      version: 1,
      ...(options.correlationId ? { correlationId: options.correlationId } : {}),
      data: {
        mediaId: options.mediaId ?? randomUUID(),
        ownerId: options.ownerId ?? randomUUID(),
        deletedAt: options.deletedAt ?? new Date().toISOString(),
      },
    }),
    'utf8',
  );
}

export function buildOtherTargetEventBuffer(
  resourceType: ShareResourceType,
  eventType: string,
): Buffer {
  const isAlbum = resourceType === 'ALBUM';
  return Buffer.from(
    JSON.stringify({
      eventId: randomUUID(),
      eventType,
      occurredAt: new Date().toISOString(),
      service: isAlbum ? 'album-service' : 'media-service',
      version: 1,
      data: isAlbum
        ? { albumId: randomUUID(), ownerId: randomUUID(), createdAt: new Date().toISOString() }
        : { mediaId: randomUUID(), ownerId: randomUUID(), uploadedAt: new Date().toISOString() },
    }),
    'utf8',
  );
}

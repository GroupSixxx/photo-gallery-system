export const ALBUM_EVENT_TYPES = {
  CREATED: 'album.created',
  UPDATED: 'album.updated',
  DELETED: 'album.deleted',
  VIEWED: 'album.viewed',
  MEDIA_ADDED: 'album.media_added',
  MEDIA_REMOVED: 'album.media_removed',
  MEDIA_REORDERED: 'album.media_reordered',
} as const;

export const EMITTABLE_ALBUM_EVENT_TYPES = [
  ALBUM_EVENT_TYPES.CREATED,
  ALBUM_EVENT_TYPES.UPDATED,
  ALBUM_EVENT_TYPES.DELETED,
  ALBUM_EVENT_TYPES.VIEWED,
  ALBUM_EVENT_TYPES.MEDIA_ADDED,
  ALBUM_EVENT_TYPES.MEDIA_REMOVED,
  ALBUM_EVENT_TYPES.MEDIA_REORDERED,
] as const;

export type AlbumEventType = (typeof EMITTABLE_ALBUM_EVENT_TYPES)[number];

export interface AlbumCreatedPayload {
  albumId: string;
  ownerId: string;
  title: string;
  purpose: string;
  createdAt: string;
}

export interface AlbumUpdatedPayload {
  albumId: string;
  ownerId: string;
  purpose?: string;
  changedFields: string[];
  updatedAt: string;
}

export interface AlbumViewedPayload {
  albumId: string;
  ownerId: string;
  purpose: string;
  viewerId: string | null;
  viewedAt: string;
}

export interface AlbumDeletedPayload {
  albumId: string;
  ownerId: string;
  deletedAt: string;
}

export interface AlbumMediaAddedPayload {
  albumId: string;
  mediaId: string;
  ownerId: string;
  position: number;
  addedAt: string;
}

export interface AlbumMediaRemovedPayload {
  albumId: string;
  mediaId: string;
  ownerId: string;
  removedAt: string;
}

export interface AlbumMediaReorderedPayload {
  albumId: string;
  ownerId: string;
  orderedMediaIds: string[];
  reorderedAt: string;
}

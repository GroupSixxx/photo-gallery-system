import type { SharePermission, ShareResourceType } from '@prisma/client';

export const SHARING_EVENT_TYPES = {
  CREATED: 'sharing.created',
  UPDATED: 'sharing.updated',
  REVOKED: 'sharing.revoked',
} as const;

export const EMITTABLE_SHARING_EVENT_TYPES = [
  SHARING_EVENT_TYPES.CREATED,
  SHARING_EVENT_TYPES.UPDATED,
  SHARING_EVENT_TYPES.REVOKED,
] as const;

export type SharingEventType =
  (typeof SHARING_EVENT_TYPES)[keyof typeof SHARING_EVENT_TYPES];

export interface SharingCreatedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  recipientUserId: string | null;
  permission: SharePermission;
  expiresAt: string | null;
  isPublic: boolean;
  createdAt: string;
}

export interface SharingUpdatedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  permission: SharePermission;
  expiresAt: string | null;
  updatedAt: string;
}

export interface SharingRevokedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  /** Additive v1 fields so Notification Service can notify grantee without DB access (D-12). */
  ownerId?: string;
  recipientUserId?: string | null;
  revokedAt: string;
}

export interface SharingEventPayloadMap {
  [SHARING_EVENT_TYPES.CREATED]: SharingCreatedPayload;
  [SHARING_EVENT_TYPES.UPDATED]: SharingUpdatedPayload;
  [SHARING_EVENT_TYPES.REVOKED]: SharingRevokedPayload;
}

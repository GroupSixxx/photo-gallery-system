export const COMMENT_EVENT_TYPES = {
  CREATED: 'comment.created',
  UPDATED: 'comment.updated',
  DELETED: 'comment.deleted',
} as const;

export const EMITTABLE_COMMENT_EVENT_TYPES = [
  COMMENT_EVENT_TYPES.CREATED,
  COMMENT_EVENT_TYPES.UPDATED,
  COMMENT_EVENT_TYPES.DELETED,
] as const;

export type CommentEventType =
  (typeof COMMENT_EVENT_TYPES)[keyof typeof COMMENT_EVENT_TYPES];

export type CommentTargetType = 'ALBUM' | 'MEDIA';

export interface CommentCreatedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  /** Additive v1 field so Notification Service can notify target owner (D-12). */
  targetOwnerId?: string;
  createdAt: string;
}

export interface CommentUpdatedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  updatedAt: string;
}

export interface CommentDeletedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  deletedAt: string;
}

export interface CommentEventPayloadMap {
  [COMMENT_EVENT_TYPES.CREATED]: CommentCreatedPayload;
  [COMMENT_EVENT_TYPES.UPDATED]: CommentUpdatedPayload;
  [COMMENT_EVENT_TYPES.DELETED]: CommentDeletedPayload;
}

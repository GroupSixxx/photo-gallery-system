import type { CommentTargetType } from '@prisma/client';
import { config } from '../config';

export interface CommentPermissionClient {
  canComment(input: {
    targetType: CommentTargetType;
    targetId: string;
    bearerToken: string;
    shareToken?: string;
    shareAlbumId?: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed Sharing Service access-check client for non-owner COMMENT grants (D-07).
 * When SHARING_SERVICE_URL is unset, returns `false` (owner-only fallback).
 */
async function checkCommentAccess(input: {
  resourceType: 'ALBUM' | 'MEDIA';
  resourceId: string;
  bearerToken: string;
  shareToken?: string;
  requestId?: string;
}): Promise<boolean> {
  if (!config.SHARING_SERVICE_URL) {
    return false;
  }

  const url = new URL('/api/v1/sharing/access-checks', config.SHARING_SERVICE_URL);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.SHARING_SERVICE_TIMEOUT_MS);
  timer.unref?.();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.bearerToken}`,
        ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
      },
      body: JSON.stringify({
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        requiredPermission: 'COMMENT',
        ...(input.shareToken ? { shareToken: input.shareToken } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return false;
    }

    const body = (await response.json()) as { data?: { allowed?: unknown } };
    return body.data?.allowed === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export const commentPermissionClient: CommentPermissionClient = {
  async canComment({
    targetType,
    targetId,
    bearerToken,
    shareToken,
    shareAlbumId,
    requestId,
  }): Promise<boolean> {
    const directAllowed = await checkCommentAccess({
      resourceType: targetType,
      resourceId: targetId,
      bearerToken,
      shareToken,
      requestId,
    });
    if (directAllowed || targetType !== 'MEDIA' || !shareAlbumId) {
      return directAllowed;
    }

    return checkCommentAccess({
      resourceType: 'ALBUM',
      resourceId: shareAlbumId,
      bearerToken,
      shareToken,
      requestId,
    });
  },
};

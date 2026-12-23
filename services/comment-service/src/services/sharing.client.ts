import type { CommentTargetType } from '@prisma/client';
import { config } from '../config';

export interface CommentPermissionClient {
  canComment(input: {
    targetType: CommentTargetType;
    targetId: string;
    bearerToken: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed Sharing Service access-check client for non-owner COMMENT grants (D-07).
 * When SHARING_SERVICE_URL is unset, returns `false` (owner-only fallback).
 */
export const commentPermissionClient: CommentPermissionClient = {
  async canComment({
    targetType,
    targetId,
    bearerToken,
    shareToken,
    requestId,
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
          Authorization: `Bearer ${bearerToken}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        body: JSON.stringify({
          resourceType: targetType,
          resourceId: targetId,
          requiredPermission: 'COMMENT',
          ...(shareToken ? { shareToken } : {}),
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
  },
};

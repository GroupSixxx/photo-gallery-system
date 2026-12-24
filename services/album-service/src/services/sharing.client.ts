import { config } from '../config';

export type AlbumSharePermission = 'VIEW' | 'COMMENT' | 'EDIT';

export interface AlbumAccessCheckResult {
  allowed: boolean;
  effectivePermission: AlbumSharePermission | null;
}

export interface SharingAccessClient {
  checkAlbumAccess(input: {
    albumId: string;
    requiredPermission: AlbumSharePermission;
    actorUserId?: string | null;
    bearerToken?: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<AlbumAccessCheckResult>;
  canAccessAlbum(input: {
    albumId: string;
    requiredPermission: AlbumSharePermission;
    actorUserId?: string | null;
    bearerToken?: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed Sharing Service access-check client for Album Service (D-07 / D-13).
 *
 * - Authenticated user-context calls forward the Bearer JWT to
 *   `POST /api/v1/sharing/access-checks`.
 * - Anonymous public share-token calls use `POST /internal/v1/sharing/access-checks`
 *   authenticated with `INTERNAL_SERVICE_TOKEN`.
 * - When `SHARING_SERVICE_URL` (or `INTERNAL_SERVICE_TOKEN` for anonymous calls)
 *   is unset, returns `{ allowed: false, effectivePermission: null }` (fail closed).
 */
export const sharingAccessClient: SharingAccessClient = {
  async checkAlbumAccess({
    albumId,
    requiredPermission,
    actorUserId,
    bearerToken,
    shareToken,
    requestId,
  }): Promise<AlbumAccessCheckResult> {
    if (!config.SHARING_SERVICE_URL) {
      return { allowed: false, effectivePermission: null };
    }

    const useInternal = !bearerToken;
    if (useInternal && (!shareToken || !config.INTERNAL_SERVICE_TOKEN)) {
      return { allowed: false, effectivePermission: null };
    }

    const endpointPath = useInternal
      ? '/internal/v1/sharing/access-checks'
      : '/api/v1/sharing/access-checks';
    const url = new URL(endpointPath, config.SHARING_SERVICE_URL);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.SHARING_SERVICE_TIMEOUT_MS);
    timer.unref?.();

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: useInternal
            ? `Bearer ${config.INTERNAL_SERVICE_TOKEN}`
            : `Bearer ${bearerToken}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        body: JSON.stringify({
          resourceType: 'ALBUM',
          resourceId: albumId,
          requiredPermission,
          ...(shareToken ? { shareToken } : {}),
          ...(useInternal ? { actorUserId: actorUserId ?? null } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        return { allowed: false, effectivePermission: null };
      }

      const body = (await response.json()) as {
        data?: { allowed?: unknown; effectivePermission?: unknown };
      };
      const perm = body.data?.effectivePermission;
      const effectivePermission: AlbumSharePermission | null =
        perm === 'VIEW' || perm === 'COMMENT' || perm === 'EDIT' ? perm : null;

      return {
        allowed: body.data?.allowed === true,
        effectivePermission,
      };
    } catch {
      return { allowed: false, effectivePermission: null };
    } finally {
      clearTimeout(timer);
    }
  },

  async canAccessAlbum(input): Promise<boolean> {
    const result = await this.checkAlbumAccess(input);
    return result.allowed;
  },
};

import { config } from '../config';

export type MediaSharePermission = 'VIEW' | 'COMMENT' | 'EDIT';

export interface MediaSharingAccessResult {
  allowed: boolean;
  effectivePermission: MediaSharePermission | null;
}

export interface MediaSharingAccessCheckInput {
  mediaId: string;
  requiredPermission?: MediaSharePermission;
  actorUserId?: string | null;
  bearerToken?: string;
  shareToken?: string;
  requestId?: string;
}

export interface AlbumSharingAccessCheckInput {
  albumId: string;
  requiredPermission?: MediaSharePermission;
  actorUserId?: string | null;
  bearerToken?: string;
  shareToken?: string;
  requestId?: string;
}

export interface SharingAccessClient {
  checkMediaAccess?(input: MediaSharingAccessCheckInput): Promise<MediaSharingAccessResult>;
  checkAlbumAccess?(input: AlbumSharingAccessCheckInput): Promise<MediaSharingAccessResult>;
  canViewMedia?(input: Omit<MediaSharingAccessCheckInput, 'requiredPermission'>): Promise<boolean>;
  canViewAlbum?(input: Omit<AlbumSharingAccessCheckInput, 'requiredPermission'>): Promise<boolean>;
}

const DENIED: MediaSharingAccessResult = { allowed: false, effectivePermission: null };

function parsePermission(value: unknown): MediaSharePermission | null {
  return value === 'VIEW' || value === 'COMMENT' || value === 'EDIT' ? value : null;
}

async function checkShareAccess(input: {
  resourceType: 'MEDIA' | 'ALBUM';
  resourceId: string;
  requiredPermission: MediaSharePermission;
  actorUserId?: string | null;
  bearerToken?: string;
  shareToken?: string;
  requestId?: string;
}): Promise<MediaSharingAccessResult> {
  if (!config.SHARING_SERVICE_URL) {
    return DENIED;
  }

  const useInternal = !input.bearerToken;
  if (useInternal && (!input.shareToken || !config.INTERNAL_SERVICE_TOKEN)) {
    return DENIED;
  }

  const endpointPath = useInternal
    ? '/internal/v1/sharing/access-checks'
    : '/api/v1/sharing/access-checks';
  const url = new URL(endpointPath, config.SHARING_SERVICE_URL);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.INTERNAL_HTTP_TIMEOUT_MS);
  timer.unref?.();

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: useInternal
          ? `Bearer ${config.INTERNAL_SERVICE_TOKEN}`
          : `Bearer ${input.bearerToken}`,
        ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
      },
      body: JSON.stringify({
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        requiredPermission: input.requiredPermission,
        ...(input.shareToken ? { shareToken: input.shareToken } : {}),
        ...(useInternal ? { actorUserId: input.actorUserId ?? null } : {}),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      return DENIED;
    }

    const body = (await response.json()) as {
      data?: { allowed?: unknown; effectivePermission?: unknown };
    };
    const allowed = body.data?.allowed === true;
    return {
      allowed,
      effectivePermission: allowed ? parsePermission(body.data?.effectivePermission) : null,
    };
  } catch {
    return DENIED;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fail-closed client for Sharing Service access checks (D-07 / D-16).
 *
 * - Authenticated user-context calls forward the Bearer JWT to
 *   `POST /api/v1/sharing/access-checks`.
 * - Anonymous public share-token calls use `POST /internal/v1/sharing/access-checks`
 *   authenticated with `INTERNAL_SERVICE_TOKEN`.
 * - Until `SHARING_SERVICE_URL` is configured, non-owners and anonymous callers are denied.
 */
export const sharingAccessClient: SharingAccessClient = {
  checkMediaAccess({ mediaId, requiredPermission = 'VIEW', actorUserId, bearerToken, shareToken, requestId }) {
    return checkShareAccess({
      resourceType: 'MEDIA',
      resourceId: mediaId,
      requiredPermission,
      actorUserId,
      bearerToken,
      shareToken,
      requestId,
    });
  },

  checkAlbumAccess({ albumId, requiredPermission = 'VIEW', actorUserId, bearerToken, shareToken, requestId }) {
    return checkShareAccess({
      resourceType: 'ALBUM',
      resourceId: albumId,
      requiredPermission,
      actorUserId,
      bearerToken,
      shareToken,
      requestId,
    });
  },

  async canViewMedia(input) {
    const result = await this.checkMediaAccess?.({ ...input, requiredPermission: 'VIEW' });
    return result?.allowed === true;
  },

  async canViewAlbum(input) {
    const result = await this.checkAlbumAccess?.({ ...input, requiredPermission: 'VIEW' });
    return result?.allowed === true;
  },
};

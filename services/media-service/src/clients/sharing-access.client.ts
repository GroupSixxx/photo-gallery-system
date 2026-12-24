import { config } from '../config';

export interface SharingAccessClient {
  canViewMedia(input: {
    mediaId: string;
    actorUserId?: string | null;
    bearerToken?: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
  canViewAlbum(input: {
    albumId: string;
    actorUserId?: string | null;
    bearerToken?: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
}

async function checkViewAccess(input: {
  resourceType: 'MEDIA' | 'ALBUM';
  resourceId: string;
  actorUserId?: string | null;
  bearerToken?: string;
  shareToken?: string;
  requestId?: string;
}): Promise<boolean> {
  if (!config.SHARING_SERVICE_URL) {
    return false;
  }

  const useInternal = !input.bearerToken;
  if (useInternal && (!input.shareToken || !config.INTERNAL_SERVICE_TOKEN)) {
    return false;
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
        requiredPermission: 'VIEW',
        ...(input.shareToken ? { shareToken: input.shareToken } : {}),
        ...(useInternal ? { actorUserId: input.actorUserId ?? null } : {}),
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

/**
 * Fail-closed client for Sharing Service access checks (D-07 / D-16).
 *
 * - Authenticated user-context calls forward the Bearer JWT to
 *   `POST /api/v1/sharing/access-checks` with `requiredPermission: 'VIEW'`.
 * - Anonymous public share-token calls use `POST /internal/v1/sharing/access-checks`
 *   authenticated with `INTERNAL_SERVICE_TOKEN`.
 * - Until `SHARING_SERVICE_URL` is configured, non-owners and anonymous callers are denied.
 */
export const sharingAccessClient: SharingAccessClient = {
  canViewMedia({ mediaId, actorUserId, bearerToken, shareToken, requestId }) {
    return checkViewAccess({
      resourceType: 'MEDIA',
      resourceId: mediaId,
      actorUserId,
      bearerToken,
      shareToken,
      requestId,
    });
  },

  canViewAlbum({ albumId, actorUserId, bearerToken, shareToken, requestId }) {
    return checkViewAccess({
      resourceType: 'ALBUM',
      resourceId: albumId,
      actorUserId,
      bearerToken,
      shareToken,
      requestId,
    });
  },
};

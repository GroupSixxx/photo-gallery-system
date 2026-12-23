import { config } from '../config';

export interface SharingAccessClient {
  canViewMedia(input: {
    mediaId: string;
    actorUserId?: string | null;
    bearerToken?: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed client for Sharing Service access checks (D-07 / D-16).
 *
 * - Authenticated user-context calls forward the Bearer JWT to
 *   `POST /api/v1/sharing/access-checks` with `requiredPermission: 'VIEW'`.
 * - Anonymous public share-token calls use `POST /internal/v1/sharing/access-checks`
 *   authenticated with `INTERNAL_CALLBACK_TOKEN`.
 * - Until `SHARING_SERVICE_URL` is configured, non-owners and anonymous callers are denied.
 */
export const sharingAccessClient: SharingAccessClient = {
  async canViewMedia({
    mediaId,
    actorUserId,
    bearerToken,
    shareToken,
    requestId,
  }): Promise<boolean> {
    if (!config.SHARING_SERVICE_URL) {
      return false;
    }

    const useInternal = !bearerToken;
    if (useInternal && !shareToken) {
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
            ? `Bearer ${config.INTERNAL_CALLBACK_TOKEN}`
            : `Bearer ${bearerToken}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        body: JSON.stringify({
          resourceType: 'MEDIA',
          resourceId: mediaId,
          requiredPermission: 'VIEW',
          ...(shareToken ? { shareToken } : {}),
          ...(useInternal ? { actorUserId: actorUserId ?? null } : {}),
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

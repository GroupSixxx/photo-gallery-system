import { config } from '../config';

export interface SharingAccessClient {
  canViewMedia(input: {
    mediaId: string;
    bearerToken: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed client for Sharing Service access checks (D-07).
 * Until `SHARING_SERVICE_URL` is configured and approved, non-owners are denied.
 */
export const sharingAccessClient: SharingAccessClient = {
  async canViewMedia({ mediaId, bearerToken, requestId }): Promise<boolean> {
    if (!config.SHARING_SERVICE_URL) {
      return false;
    }

    const url = new URL('/api/v1/sharing/access-checks', config.SHARING_SERVICE_URL);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.INTERNAL_HTTP_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearerToken}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        body: JSON.stringify({
          resourceType: 'MEDIA',
          resourceId: mediaId,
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

import { config } from '../config';

export type AlbumSharePermission = 'VIEW' | 'COMMENT' | 'EDIT';

export interface SharingAccessClient {
  canAccessAlbum(input: {
    albumId: string;
    requiredPermission: AlbumSharePermission;
    bearerToken: string;
    shareToken?: string;
    requestId?: string;
  }): Promise<boolean>;
}

/**
 * Fail-closed Sharing Service access-check client for Album Service (D-07 / D-13).
 *
 * `EDIT` allows non-destructive metadata/content updates only where explicitly
 * permitted; owner-only actions (album deletion, share management) never consult
 * this client. When SHARING_SERVICE_URL is unset, returns `false` (owner-only).
 */
export const sharingAccessClient: SharingAccessClient = {
  async canAccessAlbum({
    albumId,
    requiredPermission,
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
          resourceType: 'ALBUM',
          resourceId: albumId,
          requiredPermission,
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

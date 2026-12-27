import { config } from '../config';
import { Errors } from '../utils/errors';

export interface AlbumMediaMembership {
  exists: boolean;
  ownerId: string | null;
}

export interface AlbumAccessClient {
  assertCanReferenceOriginAlbum(input: {
    albumId: string;
    bearerToken: string;
    requestId?: string;
  }): Promise<void>;
  isMediaInAlbum(input: {
    albumId: string;
    mediaId: string;
    requestId?: string;
  }): Promise<boolean>;
  getAlbumMediaMembership?(input: {
    albumId: string;
    mediaId: string;
    requestId?: string;
  }): Promise<AlbumMediaMembership>;
}

/**
 * Internal REST lookup client to Album Service.
 */
export const albumAccessClient: AlbumAccessClient = {
  async assertCanReferenceOriginAlbum({ albumId, bearerToken, requestId }): Promise<void> {
    if (!config.ALBUM_SERVICE_URL) {
      return;
    }

    const url = new URL(`/api/v1/albums/${encodeURIComponent(albumId)}`, config.ALBUM_SERVICE_URL);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.INTERNAL_HTTP_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        throw Errors.notFound('Referenced origin album was not found.');
      }
      if (response.status === 403 || response.status === 401) {
        throw Errors.forbidden('You do not have access to the referenced origin album.');
      }
      if (!response.ok) {
        throw Errors.serviceUnavailable('Album Service is temporarily unavailable.');
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw Errors.serviceUnavailable('Album Service request timed out.');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  },

  async isMediaInAlbum(input): Promise<boolean> {
    const membership = await this.getAlbumMediaMembership!(input);
    return membership.exists;
  },

  async getAlbumMediaMembership({ albumId, mediaId, requestId }): Promise<AlbumMediaMembership> {
    if (!config.ALBUM_SERVICE_URL || !config.INTERNAL_SERVICE_TOKEN) {
      return { exists: false, ownerId: null };
    }

    const url = new URL(
      `/internal/v1/albums/${encodeURIComponent(albumId)}/media/${encodeURIComponent(mediaId)}`,
      config.ALBUM_SERVICE_URL,
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.INTERNAL_HTTP_TIMEOUT_MS);
    timer.unref?.();

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${config.INTERNAL_SERVICE_TOKEN}`,
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        return { exists: false, ownerId: null };
      }
      const body = (await response.json()) as {
        data?: { exists?: unknown; ownerId?: unknown };
      };
      return {
        exists: body.data?.exists === true,
        ownerId: typeof body.data?.ownerId === 'string' ? body.data.ownerId : null,
      };
    } catch {
      return { exists: false, ownerId: null };
    } finally {
      clearTimeout(timer);
    }
  },
};

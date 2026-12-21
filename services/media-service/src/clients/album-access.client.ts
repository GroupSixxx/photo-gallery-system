import { config } from '../config';
import { Errors } from '../utils/errors';

export interface AlbumAccessClient {
  assertCanReferenceOriginAlbum(input: {
    albumId: string;
    bearerToken: string;
    requestId?: string;
  }): Promise<void>;
}

/**
 * Optional REST lookup to Album Service before recording historical `originAlbumId`.
 * When `ALBUM_SERVICE_URL` is not configured (local isolated dev before Album Service
 * lands), logs no outbound call and allows null/provided UUID to be stored strictly
 * as non-authoritative historical upload context.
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
};

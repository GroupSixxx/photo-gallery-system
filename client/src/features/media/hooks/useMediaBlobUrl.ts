import { useEffect, useState } from 'react';
import { ApiError } from '@/shared/api';
import { mediaApi, type MediaVariantName } from '../api/mediaApi';

export interface UseMediaBlobUrlOptions {
  mediaId: string;
  variant?: MediaVariantName;
  shareToken?: string;
  shareAlbumId?: string;
  enabled?: boolean;
}

export interface UseMediaBlobUrlResult {
  objectUrl: string | null;
  isLoading: boolean;
  error: unknown;
  retry: () => void;
}

/**
 * Fetch protected image bytes via httpClient (with Bearer or X-Share-Token)
 * and expose a short-lived Object URL that is always revoked on unmount or key change.
 */
export function useMediaBlobUrl({
  mediaId,
  variant,
  shareToken,
  shareAlbumId,
  enabled = true,
}: UseMediaBlobUrlOptions): UseMediaBlobUrlResult {
  const [state, setState] = useState<{
    key: string;
    objectUrl: string | null;
    isLoading: boolean;
    error: unknown;
  }>({
    key: '',
    objectUrl: null,
    isLoading: enabled && Boolean(mediaId),
    error: null,
  });
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt((previous) => previous + 1);

  const requestKey = `${mediaId}|${variant ?? 'original'}|${shareToken ?? ''}|${shareAlbumId ?? ''}|${enabled}`;

  useEffect(() => {
    if (!enabled || !mediaId) {
      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;
    let active = true;

    async function load(): Promise<void> {
      setState({
        key: requestKey,
        objectUrl: null,
        isLoading: true,
        error: null,
      });

      try {
        let blob: Blob;
        try {
          blob = await mediaApi.fetchMediaBlob(mediaId, {
            variant,
            shareToken,
            shareAlbumId,
            signal: controller.signal,
          });
        } catch (err) {
          // If a requested variant is not ready/present yet, fall back once to original.
          if (
            variant &&
            err instanceof ApiError &&
            (err.status === 404 || err.status === 409)
          ) {
            blob = await mediaApi.fetchMediaBlob(mediaId, {
              shareToken,
              shareAlbumId,
              signal: controller.signal,
            });
          } else {
            throw err;
          }
        }

        if (!active || controller.signal.aborted) {
          return;
        }

        createdUrl = URL.createObjectURL(blob);
        setState({
          key: requestKey,
          objectUrl: createdUrl,
          isLoading: false,
          error: null,
        });
      } catch (err) {
        if (!active || controller.signal.aborted) {
          return;
        }
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setState({
          key: requestKey,
          objectUrl: null,
          isLoading: false,
          error: err,
        });
      }
    }

    void load();

    return () => {
      active = false;
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [enabled, mediaId, requestKey, shareAlbumId, shareToken, variant, attempt]);

  if (!enabled || !mediaId) {
    return { objectUrl: null, isLoading: false, error: null, retry };
  }

  if (state.key !== requestKey) {
    return { objectUrl: null, isLoading: true, error: null, retry };
  }

  return {
    objectUrl: state.objectUrl,
    isLoading: state.isLoading,
    error: state.error,
    retry,
  };
}

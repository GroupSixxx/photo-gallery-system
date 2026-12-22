import { z } from 'zod';
import { config } from '../config';
import { Errors } from '../utils/errors';

/** Media statuses that may be attached to an album. */
export const ATTACHABLE_MEDIA_STATUSES = ['PENDING', 'PROCESSING', 'READY'] as const;

export type AttachableMediaStatus = (typeof ATTACHABLE_MEDIA_STATUSES)[number];
export type MediaStatus = AttachableMediaStatus | 'FAILED';

export interface ValidatedMediaItem {
  mediaId: string;
  ownerId: string;
  status: MediaStatus;
}

export interface GetMediaItemInput {
  mediaId: string;
  bearerToken: string;
  requestId?: string;
}

export interface MediaValidationClient {
  getMediaItem(input: GetMediaItemInput): Promise<ValidatedMediaItem>;
}

type FetchLike = typeof fetch;

const mediaItemEnvelopeSchema = z.object({
  data: z.object({
    mediaId: z.string().uuid(),
    ownerId: z.string().uuid(),
    status: z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']),
  }),
});

export interface MediaServiceClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
}

/**
 * Internal HTTP client for Media Service metadata validation.
 *
 * Album Service is the sole owner of membership/ordering, but it validates
 * media existence/state before writing membership. The caller's verified
 * Bearer token and request id are forwarded so Media Service enforces its own
 * ownership/access policy. No Media credentials or database access are used.
 *
 * All upstream failures are mapped to safe standard Album Service errors:
 * - 404 -> 404 MEDIA_NOT_FOUND
 * - 401/403 -> 403 FORBIDDEN
 * - timeout, network error, 5xx, 429 or malformed response -> 503 SERVICE_UNAVAILABLE
 * - FAILED media -> 409 CONFLICT (rejected by AlbumService after validation)
 *
 * The configured timeout covers the entire operation, including response-body
 * consumption and JSON parsing, not just receipt of response headers.
 */
export class MediaServiceClient implements MediaValidationClient {
  private readonly baseUrlOverride: string | undefined;
  private readonly timeoutMsOverride: number | undefined;
  private readonly fetchFn: FetchLike;

  constructor(options: MediaServiceClientOptions = {}) {
    this.baseUrlOverride = options.baseUrl;
    this.timeoutMsOverride = options.timeoutMs;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async getMediaItem(input: GetMediaItemInput): Promise<ValidatedMediaItem> {
    const baseUrl = this.baseUrlOverride ?? config.MEDIA_SERVICE_URL;
    const timeoutMs = this.timeoutMsOverride ?? config.MEDIA_SERVICE_TIMEOUT_MS;
    const url = new URL(`/api/v1/media-items/${encodeURIComponent(input.mediaId)}`, baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    const isAborted = (error: unknown): boolean =>
      (error instanceof Error && error.name === 'AbortError') || controller.signal.aborted;

    try {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${input.bearerToken}`,
            Accept: 'application/json',
            ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
          },
          signal: controller.signal,
        });
      } catch (error) {
        if (isAborted(error)) {
          throw Errors.serviceUnavailable('Media Service request timed out.');
        }
        throw Errors.serviceUnavailable('Media Service is temporarily unavailable.');
      }

      if (response.status === 404) {
        throw Errors.mediaNotFound();
      }
      if (response.status === 401 || response.status === 403) {
        throw Errors.forbidden('You do not have access to this media item.');
      }
      if (!response.ok) {
        throw Errors.serviceUnavailable('Media Service is temporarily unavailable.');
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        if (isAborted(error)) {
          throw Errors.serviceUnavailable('Media Service request timed out.');
        }
        throw Errors.serviceUnavailable('Media Service returned an invalid response.');
      }

      const parsed = mediaItemEnvelopeSchema.safeParse(body);
      if (!parsed.success || parsed.data.data.mediaId !== input.mediaId) {
        throw Errors.serviceUnavailable('Media Service returned an invalid response.');
      }

      return parsed.data.data;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const mediaServiceClient: MediaValidationClient = new MediaServiceClient();

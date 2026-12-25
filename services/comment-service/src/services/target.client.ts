import type { CommentTargetType } from '@prisma/client';
import { z } from 'zod';
import { config } from '../config';
import { Errors } from '../utils/errors';

export type MediaStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface ValidatedTarget {
  targetType: CommentTargetType;
  targetId: string;
  ownerId: string;
  status?: MediaStatus;
}

export interface ValidateTargetInput {
  targetType: CommentTargetType;
  targetId: string;
  bearerToken: string;
  shareToken?: string;
  shareAlbumId?: string;
  requestId?: string;
}

export interface TargetValidationClient {
  validateTarget(input: ValidateTargetInput): Promise<ValidatedTarget>;
}

type FetchLike = typeof fetch;

const albumEnvelopeSchema = z.object({
  data: z.object({
    albumId: z.uuid(),
    ownerId: z.uuid(),
  }),
});

const mediaEnvelopeSchema = z.object({
  data: z.object({
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    status: z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']),
  }),
});

export interface TargetServiceClientOptions {
  albumBaseUrl?: string;
  albumTimeoutMs?: number;
  mediaBaseUrl?: string;
  mediaTimeoutMs?: number;
  fetchFn?: FetchLike;
}

/**
 * Internal HTTP client for validating Album and Media comment targets.
 *
 * Comment Service forwards the caller's verified Bearer token and request id
 * to the owning service (`GET /api/v1/albums/:albumId` or
 * `GET /api/v1/media-items/:mediaId`), never holds a database transaction
 * open across the HTTP call, and never queries another service's database.
 *
 * Error mapping:
 * - 404 -> 404 ALBUM_NOT_FOUND or MEDIA_NOT_FOUND
 * - 401/403 -> 403 FORBIDDEN
 * - timeout, network error, 5xx, 429 or malformed response -> 503 SERVICE_UNAVAILABLE
 */
export class TargetServiceClient implements TargetValidationClient {
  private readonly albumBaseUrlOverride: string | undefined;
  private readonly albumTimeoutMsOverride: number | undefined;
  private readonly mediaBaseUrlOverride: string | undefined;
  private readonly mediaTimeoutMsOverride: number | undefined;
  private readonly fetchFn: FetchLike;

  constructor(options: TargetServiceClientOptions = {}) {
    this.albumBaseUrlOverride = options.albumBaseUrl;
    this.albumTimeoutMsOverride = options.albumTimeoutMs;
    this.mediaBaseUrlOverride = options.mediaBaseUrl;
    this.mediaTimeoutMsOverride = options.mediaTimeoutMs;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async validateTarget(input: ValidateTargetInput): Promise<ValidatedTarget> {
    if (input.targetType === 'ALBUM') {
      return this.fetchAlbumTarget(input);
    }
    return this.fetchMediaTarget(input);
  }

  private async fetchAlbumTarget(input: ValidateTargetInput): Promise<ValidatedTarget> {
    const baseUrl = this.albumBaseUrlOverride ?? config.ALBUM_SERVICE_URL;
    const timeoutMs = this.albumTimeoutMsOverride ?? config.ALBUM_SERVICE_TIMEOUT_MS;
    const expectedTargetId = input.targetId.toLowerCase();
    const url = new URL(`/api/v1/albums/${encodeURIComponent(expectedTargetId)}`, baseUrl);

    const body = await this.fetchJson(
      url,
      timeoutMs,
      input,
      'Album Service',
      () => Errors.albumNotFound(),
      'You do not have access to this album.',
    );

    const parsed = albumEnvelopeSchema.safeParse(body);
    if (!parsed.success || parsed.data.data.albumId.toLowerCase() !== expectedTargetId) {
      throw Errors.serviceUnavailable('Album Service returned an invalid response.');
    }

    return {
      targetType: 'ALBUM',
      targetId: parsed.data.data.albumId.toLowerCase(),
      ownerId: parsed.data.data.ownerId.toLowerCase(),
    };
  }

  private async fetchMediaTarget(input: ValidateTargetInput): Promise<ValidatedTarget> {
    const baseUrl = this.mediaBaseUrlOverride ?? config.MEDIA_SERVICE_URL;
    const timeoutMs = this.mediaTimeoutMsOverride ?? config.MEDIA_SERVICE_TIMEOUT_MS;
    const expectedTargetId = input.targetId.toLowerCase();
    const url = new URL(`/api/v1/media-items/${encodeURIComponent(expectedTargetId)}`, baseUrl);

    const body = await this.fetchJson(
      url,
      timeoutMs,
      input,
      'Media Service',
      () => Errors.mediaNotFound(),
      'You do not have access to this media item.',
    );

    const parsed = mediaEnvelopeSchema.safeParse(body);
    if (!parsed.success || parsed.data.data.mediaId.toLowerCase() !== expectedTargetId) {
      throw Errors.serviceUnavailable('Media Service returned an invalid response.');
    }

    return {
      targetType: 'MEDIA',
      targetId: parsed.data.data.mediaId.toLowerCase(),
      ownerId: parsed.data.data.ownerId.toLowerCase(),
      status: parsed.data.data.status,
    };
  }

  private async fetchJson(
    url: URL,
    timeoutMs: number,
    input: ValidateTargetInput,
    serviceLabel: string,
    notFoundFactory: () => Error,
    forbiddenMessage: string,
  ): Promise<unknown> {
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
            ...(input.shareToken ? { 'X-Share-Token': input.shareToken } : {}),
            ...(input.shareAlbumId ? { 'X-Share-Album-Id': input.shareAlbumId } : {}),
            ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
          },
          signal: controller.signal,
        });
      } catch (error) {
        if (isAborted(error)) {
          throw Errors.serviceUnavailable(`${serviceLabel} request timed out.`);
        }
        throw Errors.serviceUnavailable(`${serviceLabel} is temporarily unavailable.`);
      }

      if (response.status === 404) {
        throw notFoundFactory();
      }
      if (response.status === 401 || response.status === 403) {
        throw Errors.forbidden(forbiddenMessage);
      }
      if (!response.ok) {
        throw Errors.serviceUnavailable(`${serviceLabel} is temporarily unavailable.`);
      }

      try {
        return await response.json();
      } catch (error) {
        if (isAborted(error)) {
          throw Errors.serviceUnavailable(`${serviceLabel} request timed out.`);
        }
        throw Errors.serviceUnavailable(`${serviceLabel} returned an invalid response.`);
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

export const targetServiceClient: TargetValidationClient = new TargetServiceClient();

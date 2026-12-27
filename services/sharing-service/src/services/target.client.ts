import type { ShareResourceType } from '@prisma/client';
import { z } from 'zod';
import { config } from '../config';
import { Errors } from '../utils/errors';

export interface ValidatedTarget {
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
}

export interface ValidateTargetInput {
  resourceType: ShareResourceType;
  resourceId: string;
  bearerToken: string;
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
 * Internal HTTP client for verifying target Album / Media existence and ownership.
 *
 * Sharing Service forwards the caller's verified Bearer token and X-Request-Id
 * to the owning service (`GET /api/v1/albums/:albumId` or
 * `GET /api/v1/media-items/:mediaId`), never holds a database transaction
 * open across the HTTP call, and never queries another service's database.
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
    if (input.resourceType === 'ALBUM') {
      return this.fetchAlbumTarget(input);
    }
    return this.fetchMediaTarget(input);
  }

  private async fetchAlbumTarget(input: ValidateTargetInput): Promise<ValidatedTarget> {
    const baseUrl = this.albumBaseUrlOverride ?? config.ALBUM_SERVICE_URL;
    const timeoutMs = this.albumTimeoutMsOverride ?? config.ALBUM_SERVICE_TIMEOUT_MS;
    const expectedResourceId = input.resourceId.toLowerCase();
    const url = new URL(`/api/v1/albums/${encodeURIComponent(expectedResourceId)}`, baseUrl);

    const body = await this.fetchJson(
      url,
      timeoutMs,
      input,
      'Album Service',
      () => Errors.albumNotFound(),
      'You do not have access to this album.',
    );

    const parsed = albumEnvelopeSchema.safeParse(body);
    if (!parsed.success || parsed.data.data.albumId.toLowerCase() !== expectedResourceId) {
      throw Errors.serviceUnavailable('Album Service returned an invalid response.');
    }

    return {
      resourceType: 'ALBUM',
      resourceId: parsed.data.data.albumId.toLowerCase(),
      ownerId: parsed.data.data.ownerId.toLowerCase(),
    };
  }

  private async fetchMediaTarget(input: ValidateTargetInput): Promise<ValidatedTarget> {
    const baseUrl = this.mediaBaseUrlOverride ?? config.MEDIA_SERVICE_URL;
    const timeoutMs = this.mediaTimeoutMsOverride ?? config.MEDIA_SERVICE_TIMEOUT_MS;
    const expectedResourceId = input.resourceId.toLowerCase();
    const url = new URL(`/api/v1/media-items/${encodeURIComponent(expectedResourceId)}`, baseUrl);

    const body = await this.fetchJson(
      url,
      timeoutMs,
      input,
      'Media Service',
      () => Errors.mediaNotFound(),
      'You do not have access to this media item.',
    );

    const parsed = mediaEnvelopeSchema.safeParse(body);
    if (!parsed.success || parsed.data.data.mediaId.toLowerCase() !== expectedResourceId) {
      throw Errors.serviceUnavailable('Media Service returned an invalid response.');
    }

    return {
      resourceType: 'MEDIA',
      resourceId: parsed.data.data.mediaId.toLowerCase(),
      ownerId: parsed.data.data.ownerId.toLowerCase(),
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

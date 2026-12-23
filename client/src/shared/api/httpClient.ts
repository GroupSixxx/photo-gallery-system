import { env } from '@/shared/config/env';
import { tokenStore } from '@/shared/auth/tokenStore';
import type { AuthTokens } from '@/shared/auth/types';
import {
  ApiError,
  createNetworkError,
  type ApiErrorInput,
} from './errors';
import type { ApiErrorEnvelope } from '@/shared/types/api';

export const AUTH_UNAUTHORIZED_EVENT = 'photo-gallery:auth-unauthorized';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue>;
export type ResponseType = 'json' | 'blob' | 'text' | 'void';

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  formData?: FormData;
  query?: QueryParams;
  headers?: HeadersInit;
  signal?: AbortSignal;
  /** Attach the current Bearer token. Defaults to true. */
  auth?: boolean;
  /** Do not attempt refresh/retry on a 401. */
  skipAuthRefresh?: boolean;
  responseType?: ResponseType;
}

export interface UploadProgress {
  loaded: number;
  total: number;
  /** 0–100 when total is known, otherwise 0. */
  percent: number;
}

export interface UploadOptions {
  method?: 'POST' | 'PUT';
  query?: QueryParams;
  headers?: HeadersInit;
  auth?: boolean;
  skipAuthRefresh?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
}

function buildQueryString(query?: QueryParams): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

function buildUrl(path: string, query?: QueryParams): string {
  if (/^https?:\/\//i.test(path)) {
    return `${path}${buildQueryString(query)}`;
  }

  const base = env.apiBaseUrl.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const combined = `${base}${normalizedPath}`;
  const absolute =
    combined.startsWith('/') && typeof window !== 'undefined' && window.location.origin
      ? `${window.location.origin}${combined}`
      : combined;

  return `${absolute}${buildQueryString(query)}`;
}

/** Resolve a path and query against the configured API base URL. */
export function resolveApiUrl(path: string, query?: QueryParams): string {
  return buildUrl(path, query);
}

function defaultCodeForStatus(status: number): string {
  if (status === 400) return 'VALIDATION_ERROR';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 422) return 'VALIDATION_ERROR';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'REQUEST_FAILED';
}

function parseErrorPayload(
  payload: unknown,
  status: number,
  requestIdHeader: string | null,
): ApiErrorInput {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof (payload as ApiErrorEnvelope).error === 'object' &&
    (payload as ApiErrorEnvelope).error !== null
  ) {
    const envelopeError = (payload as ApiErrorEnvelope).error;
    return {
      status,
      code:
        typeof envelopeError.code === 'string' && envelopeError.code.length > 0
          ? envelopeError.code
          : defaultCodeForStatus(status),
      message:
        typeof envelopeError.message === 'string' && envelopeError.message.length > 0
          ? envelopeError.message
          : `Request failed with status ${status}.`,
      details: envelopeError.details,
      requestId: envelopeError.requestId ?? requestIdHeader ?? undefined,
    };
  }

  return {
    status,
    code: defaultCodeForStatus(status),
    message: `Request failed with status ${status}.`,
    requestId: requestIdHeader ?? undefined,
  };
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    const text = await response.text();
    if (text.length > 0) {
      payload = JSON.parse(text) as unknown;
    }
  } catch {
    // Non-JSON error bodies still map to a stable ApiError below.
  }

  return new ApiError(
    parseErrorPayload(payload, response.status, response.headers.get('x-request-id')),
  );
}

function notifyUnauthorized(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT));
  }
}

let refreshInFlight: Promise<AuthTokens | null> | null = null;

async function performRefresh(): Promise<AuthTokens | null> {
  const refreshToken = tokenStore.getRefreshToken();
  if (!refreshToken) return null;

  let response: Response;
  try {
    response = await fetch(buildUrl('/auth/refresh'), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) {
      tokenStore.clearTokens();
      notifyUnauthorized();
    }
    return null;
  }

  try {
    const payload = (await response.json()) as Partial<AuthTokens> | null;
    if (
      !payload ||
      typeof payload.accessToken !== 'string' ||
      typeof payload.refreshToken !== 'string'
    ) {
      tokenStore.clearTokens();
      notifyUnauthorized();
      return null;
    }
    const tokens = payload as AuthTokens;
    tokenStore.setTokens(tokens);
    return tokens;
  } catch {
    return null;
  }
}

/**
 * Rotate the stored refresh token (single-flight across concurrent callers) and
 * return the new token set, or `null` when no usable session exists.
 */
export function refreshStoredSession(): Promise<AuthTokens | null> {
  if (!refreshInFlight) {
    refreshInFlight = performRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

async function executeRequest<T>(
  path: string,
  options: RequestOptions,
  hasRetried: boolean,
): Promise<T> {
  const url = buildUrl(path, options.query);
  const headers = new Headers(options.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', options.responseType === 'blob' ? '*/*' : 'application/json');
  }
  if (options.auth !== false) {
    const accessToken = tokenStore.getAccessToken();
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.body !== undefined) {
    if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw createNetworkError();
  }

  if (!response.ok) {
    const apiError = await toApiError(response);
    if (
      apiError.status === 401 &&
      options.auth !== false &&
      !options.skipAuthRefresh &&
      !hasRetried
    ) {
      const refreshed = await refreshStoredSession();
      if (refreshed) {
        return executeRequest<T>(path, options, true);
      }
      if (!tokenStore.getRefreshToken()) {
        tokenStore.clearTokens();
        notifyUnauthorized();
      }
    }
    throw apiError;
  }

  if (
    options.responseType === 'void' ||
    response.status === 204 ||
    response.status === 205
  ) {
    return undefined as T;
  }
  if (options.responseType === 'blob') {
    return (await response.blob()) as T;
  }
  if (options.responseType === 'text') {
    return (await response.text()) as T;
  }

  const text = await response.text();
  if (text.length === 0) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError({
      status: response.status,
      code: 'INVALID_RESPONSE',
      message: 'The server returned an unexpected response.',
      requestId: response.headers.get('x-request-id') ?? undefined,
    });
  }
}

function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return executeRequest<T>(path, options, false);
}

type MethodOptions = Omit<RequestOptions, 'method'>;
type UploadOnlyOptions = Omit<UploadOptions, 'method'>;

function errorFromXhr(xhr: XMLHttpRequest): ApiError {
  let payload: unknown = null;
  try {
    if (xhr.responseText.length > 0) {
      payload = JSON.parse(xhr.responseText) as unknown;
    }
  } catch {
    // Ignore malformed error bodies.
  }
  return new ApiError(
    parseErrorPayload(payload, xhr.status, xhr.getResponseHeader('x-request-id')),
  );
}

function runUpload<T>(
  path: string,
  formData: FormData,
  options: UploadOptions,
  hasRetried: boolean,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open(options.method ?? 'POST', buildUrl(path, options.query), true);
    xhr.setRequestHeader('Accept', 'application/json');

    const headers = new Headers(options.headers);
    if (options.auth !== false) {
      const accessToken = tokenStore.getAccessToken();
      if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    }
    headers.forEach((value, key) => {
      if (key.toLowerCase() === 'authorization') return;
      xhr.setRequestHeader(key, value);
    });

    const abortHandler = () => xhr.abort();
    options.signal?.addEventListener('abort', abortHandler, { once: true });
    const cleanup = () => {
      options.signal?.removeEventListener('abort', abortHandler);
    };

    xhr.upload.onprogress = (event) => {
      if (!options.onProgress) return;
      const total = event.lengthComputable ? event.total : 0;
      const percent = total > 0 ? Math.min(100, Math.round((event.loaded / total) * 100)) : 0;
      options.onProgress({ loaded: event.loaded, total, percent });
    };

    xhr.onerror = () => {
      cleanup();
      reject(createNetworkError());
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException('Upload aborted', 'AbortError'));
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        if (xhr.status === 204 || xhr.status === 205 || xhr.responseText.length === 0) {
          resolve(undefined as T);
          return;
        }
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(
            new ApiError({
              status: xhr.status,
              code: 'INVALID_RESPONSE',
              message: 'The server returned an unexpected response.',
              requestId: xhr.getResponseHeader('x-request-id') ?? undefined,
            }),
          );
        }
        return;
      }

      const apiError = errorFromXhr(xhr);
      if (
        apiError.status === 401 &&
        options.auth !== false &&
        !options.skipAuthRefresh &&
        !hasRetried
      ) {
        void refreshStoredSession().then((refreshed) => {
          if (refreshed) {
            runUpload<T>(path, formData, options, true).then(resolve, reject);
            return;
          }
          if (!tokenStore.getRefreshToken()) {
            tokenStore.clearTokens();
            notifyUnauthorized();
          }
          reject(apiError);
        });
        return;
      }
      reject(apiError);
    };

    xhr.send(formData);
  });
}

export const httpClient = {
  get<T>(path: string, options: MethodOptions = {}): Promise<T> {
    return request<T>(path, { ...options, method: 'GET' });
  },

  post<T>(path: string, options: MethodOptions = {}): Promise<T> {
    return request<T>(path, { ...options, method: 'POST' });
  },

  put<T>(path: string, options: MethodOptions = {}): Promise<T> {
    return request<T>(path, { ...options, method: 'PUT' });
  },

  patch<T>(path: string, options: MethodOptions = {}): Promise<T> {
    return request<T>(path, { ...options, method: 'PATCH' });
  },

  delete<T>(path: string, options: MethodOptions = {}): Promise<T> {
    return request<T>(path, { ...options, method: 'DELETE' });
  },

  /** Multipart upload with progress callbacks and a single 401 refresh retry. */
  uploadWithProgress<T>(
    path: string,
    formData: FormData,
    options: UploadOnlyOptions = {},
  ): Promise<T> {
    return runUpload<T>(path, formData, options, false);
  },

  /** Fetch binary content (e.g. private media) with Bearer/Share-Token headers. */
  fetchBlob(path: string, options: MethodOptions = {}): Promise<Blob> {
    return request<Blob>(path, { ...options, method: 'GET', responseType: 'blob' });
  },
};

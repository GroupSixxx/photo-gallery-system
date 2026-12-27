import { httpClient, type QueryParams, type UploadProgress } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type MediaStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
export type MediaVariantName = 'thumbnail' | 'display';
export type MediaPermission = 'VIEW' | 'COMMENT' | 'EDIT';

export interface MediaVariantDto {
  variant: MediaVariantName | string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface MediaItemDto {
  mediaId: string;
  ownerId: string;
  originAlbumId: string | null;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  status: MediaStatus;
  errorCode: string | null;
  variants: MediaVariantDto[];
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  effectivePermission?: MediaPermission;
}

export interface ListMediaParams {
  page?: number;
  limit?: number;
  status?: MediaStatus;
}

export interface MediaListResponse {
  data: MediaItemDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface UploadMediaOptions {
  file: File;
  originAlbumId?: string;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

export interface FetchMediaBlobOptions {
  variant?: MediaVariantName;
  shareToken?: string;
  shareAlbumId?: string;
  download?: boolean;
  track?: 'view';
  signal?: AbortSignal;
}

export interface GetMediaOptions {
  shareToken?: string;
  shareAlbumId?: string;
  signal?: AbortSignal;
}

export interface UpdateMediaInput {
  originalFilename: string;
}

export interface UpdateMediaOptions {
  shareToken?: string;
  shareAlbumId?: string;
}

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_IMAGE_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

export const mediaApi = {
  listMedia(params: ListMediaParams = {}): Promise<MediaListResponse> {
    const query: QueryParams = {
      page: params.page,
      limit: params.limit,
      status: params.status,
    };
    return httpClient.get<MediaListResponse>('/media-items', { query });
  },

  async getMedia(mediaId: string, options: GetMediaOptions = {}): Promise<MediaItemDto> {
    const headers: Record<string, string> = {};
    if (options.shareToken) headers['X-Share-Token'] = options.shareToken;
    if (options.shareAlbumId) headers['X-Share-Album-Id'] = options.shareAlbumId;
    const response = await httpClient.get<DataResponse<MediaItemDto>>(
      `/media-items/${encodeURIComponent(mediaId)}`,
      {
        headers: Object.keys(headers).length > 0 ? headers : undefined,
        auth: options.shareToken ? false : true,
        signal: options.signal,
      },
    );
    return response.data;
  },

  async uploadMediaWithProgress(options: UploadMediaOptions): Promise<MediaItemDto> {
    const formData = new FormData();
    formData.append('file', options.file);
    if (options.originAlbumId) {
      formData.append('originAlbumId', options.originAlbumId);
    }

    const response = await httpClient.uploadWithProgress<DataResponse<MediaItemDto>>(
      '/media-items',
      formData,
      {
        onProgress: options.onProgress,
        signal: options.signal,
      },
    );
    return response.data;
  },

  async updateMedia(
    mediaId: string,
    input: UpdateMediaInput,
    options: UpdateMediaOptions = {},
  ): Promise<MediaItemDto> {
    const headers: Record<string, string> = {};
    if (options.shareToken) headers['X-Share-Token'] = options.shareToken;
    if (options.shareAlbumId) headers['X-Share-Album-Id'] = options.shareAlbumId;
    const response = await httpClient.patch<DataResponse<MediaItemDto>>(
      `/media-items/${encodeURIComponent(mediaId)}`,
      {
        body: input,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      },
    );
    return response.data;
  },

  deleteMedia(mediaId: string): Promise<void> {
    return httpClient.delete<void>(`/media-items/${encodeURIComponent(mediaId)}`);
  },

  fetchMediaBlob(mediaId: string, options: FetchMediaBlobOptions = {}): Promise<Blob> {
    const query: QueryParams = {};
    if (options.variant) query.variant = options.variant;
    if (options.download) query.download = 'true';
    if (options.track) query.track = options.track;
    const headers: Record<string, string> = {};
    if (options.shareToken) headers['X-Share-Token'] = options.shareToken;
    if (options.shareAlbumId) headers['X-Share-Album-Id'] = options.shareAlbumId;

    return httpClient.fetchBlob(`/media-items/${encodeURIComponent(mediaId)}/content`, {
      query: Object.keys(query).length > 0 ? query : undefined,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      auth: options.shareToken ? false : true,
      signal: options.signal,
    });
  },
};

export const mediaQueryKeys = {
  all: ['media'] as const,
  lists: () => ['media', 'list'] as const,
  list: (params: { page: number; limit: number; status?: MediaStatus }) =>
    ['media', 'list', params] as const,
  detail: (mediaId: string, shareToken?: string, shareAlbumId?: string) =>
    ['media', 'detail', mediaId, shareToken ?? null, shareAlbumId ?? null] as const,
};

export function validateUploadFile(file: File): string | null {
  if (
    !ALLOWED_IMAGE_MIME_TYPES.includes(
      file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number],
    )
  ) {
    return 'Only JPEG, PNG, and WebP images are supported.';
  }
  if (file.size === 0) {
    return 'The selected file is empty.';
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return 'Image exceeds the 20 MB maximum upload size.';
  }
  return null;
}

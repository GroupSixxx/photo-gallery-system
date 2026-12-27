import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type AlbumSortBy = 'createdAt' | 'updatedAt' | 'title';
export type SortOrder = 'asc' | 'desc';
export type AlbumPermission = 'VIEW' | 'COMMENT' | 'EDIT';
export type AlbumPurpose =
  | 'EXHIBITION'
  | 'WEDDING'
  | 'FRIENDS'
  | 'INDIVIDUAL'
  | 'GROUP'
  | 'OTHER';

export const ALBUM_PURPOSE_OPTIONS: Array<{ value: AlbumPurpose; label: string }> = [
  { value: 'EXHIBITION', label: 'Exhibition' },
  { value: 'WEDDING', label: 'Wedding' },
  { value: 'FRIENDS', label: 'Friends' },
  { value: 'INDIVIDUAL', label: 'Individual' },
  { value: 'GROUP', label: 'Group' },
  { value: 'OTHER', label: 'Other' },
];

export function formatAlbumPurpose(purpose?: AlbumPurpose | string): string {
  const found = ALBUM_PURPOSE_OPTIONS.find((opt) => opt.value === purpose);
  return found ? found.label : 'Other';
}

export interface AlbumDto {
  albumId: string;
  ownerId: string;
  title: string;
  description: string | null;
  purpose?: AlbumPurpose;
  createdAt: string;
  updatedAt: string;
  effectivePermission?: AlbumPermission;
}

export interface AlbumMediaDto {
  albumId: string;
  mediaId: string;
  position: number;
  addedAt: string;
}

export interface ReorderAlbumMediaResult {
  albumId: string;
  orderedMediaIds: string[];
  reorderedAt: string;
}

export interface ListAlbumsParams {
  page?: number;
  pageSize?: number;
  purpose?: AlbumPurpose;
  sortBy?: AlbumSortBy;
  sortOrder?: SortOrder;
}

export interface ListAlbumMediaParams {
  page?: number;
  pageSize?: number;
  shareToken?: string;
}

export interface GetAlbumOptions {
  shareToken?: string;
}

export interface AlbumListResponse {
  data: AlbumDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface AlbumMediaListResponse {
  data: AlbumMediaDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateAlbumInput {
  title: string;
  description?: string | null;
  purpose?: AlbumPurpose;
}

export interface UpdateAlbumInput {
  title?: string;
  description?: string | null;
  purpose?: AlbumPurpose;
}

export interface AlbumMutationOptions {
  shareToken?: string;
}

export const albumsApi = {
  listAlbums(params: ListAlbumsParams = {}): Promise<AlbumListResponse> {
    const query: QueryParams = {
      page: params.page,
      pageSize: params.pageSize,
      purpose: params.purpose,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    };
    return httpClient.get<AlbumListResponse>('/albums', { query });
  },

  async createAlbum(input: CreateAlbumInput): Promise<AlbumDto> {
    const response = await httpClient.post<DataResponse<AlbumDto>>('/albums', {
      body: {
        title: input.title,
        description: input.description ?? null,
        purpose: input.purpose ?? 'OTHER',
      },
    });
    return response.data;
  },

  async getAlbum(albumId: string, options: GetAlbumOptions = {}): Promise<AlbumDto> {
    const headers: HeadersInit | undefined = options.shareToken
      ? { 'X-Share-Token': options.shareToken }
      : undefined;
    const response = await httpClient.get<DataResponse<AlbumDto>>(
      `/albums/${encodeURIComponent(albumId)}`,
      {
        headers,
        auth: options.shareToken ? false : true,
      },
    );
    return response.data;
  },

  async updateAlbum(
    albumId: string,
    input: UpdateAlbumInput,
    options: AlbumMutationOptions = {},
  ): Promise<AlbumDto> {
    const headers: HeadersInit | undefined = options.shareToken
      ? { 'X-Share-Token': options.shareToken }
      : undefined;
    const response = await httpClient.patch<DataResponse<AlbumDto>>(
      `/albums/${encodeURIComponent(albumId)}`,
      { body: input, headers },
    );
    return response.data;
  },

  deleteAlbum(albumId: string): Promise<void> {
    return httpClient.delete<void>(`/albums/${encodeURIComponent(albumId)}`);
  },

  listAlbumMedia(
    albumId: string,
    params: ListAlbumMediaParams = {},
  ): Promise<AlbumMediaListResponse> {
    const query: QueryParams = {
      page: params.page,
      pageSize: params.pageSize,
    };
    const headers: HeadersInit | undefined = params.shareToken
      ? { 'X-Share-Token': params.shareToken }
      : undefined;
    return httpClient.get<AlbumMediaListResponse>(
      `/albums/${encodeURIComponent(albumId)}/media`,
      {
        query,
        headers,
        auth: params.shareToken ? false : true,
      },
    );
  },

  async addAlbumMedia(
    albumId: string,
    mediaId: string,
    options: AlbumMutationOptions = {},
  ): Promise<AlbumMediaDto> {
    const headers: HeadersInit | undefined = options.shareToken
      ? { 'X-Share-Token': options.shareToken }
      : undefined;
    const response = await httpClient.post<DataResponse<AlbumMediaDto>>(
      `/albums/${encodeURIComponent(albumId)}/media`,
      { body: { mediaId }, headers },
    );
    return response.data;
  },

  removeAlbumMedia(
    albumId: string,
    mediaId: string,
    options: AlbumMutationOptions = {},
  ): Promise<void> {
    const headers: HeadersInit | undefined = options.shareToken
      ? { 'X-Share-Token': options.shareToken }
      : undefined;
    return httpClient.delete<void>(
      `/albums/${encodeURIComponent(albumId)}/media/${encodeURIComponent(mediaId)}`,
      { headers },
    );
  },

  async reorderAlbumMedia(
    albumId: string,
    orderedMediaIds: string[],
    options: AlbumMutationOptions = {},
  ): Promise<ReorderAlbumMediaResult> {
    const headers: HeadersInit | undefined = options.shareToken
      ? { 'X-Share-Token': options.shareToken }
      : undefined;
    const response = await httpClient.put<DataResponse<ReorderAlbumMediaResult>>(
      `/albums/${encodeURIComponent(albumId)}/media/order`,
      { body: { orderedMediaIds }, headers },
    );
    return response.data;
  },
};

export const albumQueryKeys = {
  all: ['albums'] as const,
  lists: () => ['albums', 'list'] as const,
  list: (params: ListAlbumsParams) => ['albums', 'list', params] as const,
  detail: (albumId: string) => ['albums', 'detail', albumId] as const,
  media: (albumId: string, params?: ListAlbumMediaParams) =>
    ['albums', 'media', albumId, params ?? null] as const,
};

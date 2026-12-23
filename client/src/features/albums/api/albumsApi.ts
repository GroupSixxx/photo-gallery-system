import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type AlbumSortBy = 'createdAt' | 'updatedAt' | 'title';
export type SortOrder = 'asc' | 'desc';

export interface AlbumDto {
  albumId: string;
  ownerId: string;
  title: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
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
  sortBy?: AlbumSortBy;
  sortOrder?: SortOrder;
}

export interface ListAlbumMediaParams {
  page?: number;
  pageSize?: number;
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
}

export interface UpdateAlbumInput {
  title?: string;
  description?: string | null;
}

export const albumsApi = {
  listAlbums(params: ListAlbumsParams = {}): Promise<AlbumListResponse> {
    const query: QueryParams = {
      page: params.page,
      pageSize: params.pageSize,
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
      },
    });
    return response.data;
  },

  async getAlbum(albumId: string): Promise<AlbumDto> {
    const response = await httpClient.get<DataResponse<AlbumDto>>(
      `/albums/${encodeURIComponent(albumId)}`,
    );
    return response.data;
  },

  async updateAlbum(albumId: string, input: UpdateAlbumInput): Promise<AlbumDto> {
    const response = await httpClient.patch<DataResponse<AlbumDto>>(
      `/albums/${encodeURIComponent(albumId)}`,
      { body: input },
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
    return httpClient.get<AlbumMediaListResponse>(
      `/albums/${encodeURIComponent(albumId)}/media`,
      { query },
    );
  },

  async addAlbumMedia(albumId: string, mediaId: string): Promise<AlbumMediaDto> {
    const response = await httpClient.post<DataResponse<AlbumMediaDto>>(
      `/albums/${encodeURIComponent(albumId)}/media`,
      { body: { mediaId } },
    );
    return response.data;
  },

  removeAlbumMedia(albumId: string, mediaId: string): Promise<void> {
    return httpClient.delete<void>(
      `/albums/${encodeURIComponent(albumId)}/media/${encodeURIComponent(mediaId)}`,
    );
  },

  async reorderAlbumMedia(
    albumId: string,
    orderedMediaIds: string[],
  ): Promise<ReorderAlbumMediaResult> {
    const response = await httpClient.put<DataResponse<ReorderAlbumMediaResult>>(
      `/albums/${encodeURIComponent(albumId)}/media/order`,
      { body: { orderedMediaIds } },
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

import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type CommentTargetType = 'ALBUM' | 'MEDIA';
export type CommentSortBy = 'createdAt' | 'updatedAt';
export type SortOrder = 'asc' | 'desc';

export interface CommentDto {
  commentId: string;
  targetType: CommentTargetType;
  targetId: string;
  authorId: string;
  parentId: string | null;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface ListCommentsParams {
  targetType: CommentTargetType;
  targetId: string;
  parentId?: string;
  topLevelOnly?: boolean;
  page?: number;
  pageSize?: number;
  sortBy?: CommentSortBy;
  sortOrder?: SortOrder;
  shareToken?: string;
  shareAlbumId?: string;
}

export interface CommentListResponse {
  data: CommentDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateCommentInput {
  targetType: CommentTargetType;
  targetId: string;
  content: string;
  parentId?: string | null;
  shareToken?: string;
  shareAlbumId?: string;
}

export interface PublicAuthorProfile {
  userId: string;
  displayName: string | null;
}

function shareContextHeaders(shareToken?: string, shareAlbumId?: string): HeadersInit | undefined {
  const headers: Record<string, string> = {};
  if (shareToken) headers['X-Share-Token'] = shareToken;
  if (shareAlbumId) headers['X-Share-Album-Id'] = shareAlbumId;
  return Object.keys(headers).length > 0 ? headers : undefined;
}

export const commentsApi = {
  list(params: ListCommentsParams): Promise<CommentListResponse> {
    const query: QueryParams = {
      targetType: params.targetType,
      targetId: params.targetId,
      parentId: params.parentId,
      topLevelOnly:
        params.topLevelOnly === undefined ? undefined : String(params.topLevelOnly),
      page: params.page,
      pageSize: params.pageSize,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    };
    return httpClient.get<CommentListResponse>('/comments', {
      query,
      headers: shareContextHeaders(params.shareToken, params.shareAlbumId),
    });
  },

  async create(input: CreateCommentInput): Promise<CommentDto> {
    const payload: Record<string, unknown> = {
      targetType: input.targetType,
      targetId: input.targetId,
      content: input.content,
    };
    if (input.parentId !== undefined) {
      payload.parentId = input.parentId;
    }
    const response = await httpClient.post<DataResponse<CommentDto>>('/comments', {
      body: payload,
      headers: shareContextHeaders(input.shareToken, input.shareAlbumId),
    });
    return response.data;
  },

  async update(
    commentId: string,
    content: string,
    shareToken?: string,
    shareAlbumId?: string,
  ): Promise<CommentDto> {
    const response = await httpClient.patch<DataResponse<CommentDto>>(
      `/comments/${encodeURIComponent(commentId)}`,
      {
        body: { content },
        headers: shareContextHeaders(shareToken, shareAlbumId),
      },
    );
    return response.data;
  },

  remove(commentId: string, shareToken?: string, shareAlbumId?: string): Promise<void> {
    return httpClient.delete<void>(`/comments/${encodeURIComponent(commentId)}`, {
      headers: shareContextHeaders(shareToken, shareAlbumId),
    });
  },

  async getAuthorProfile(userId: string): Promise<PublicAuthorProfile> {
    const response = await httpClient.get<DataResponse<PublicAuthorProfile>>(
      `/users/${encodeURIComponent(userId)}`,
    );
    return response.data;
  },
};

export const commentQueryKeys = {
  all: ['comments'] as const,
  target: (targetType: CommentTargetType, targetId: string) =>
    ['comments', targetType, targetId] as const,
  list: (params: ListCommentsParams) => ['comments', 'list', params] as const,
  author: (userId: string) => ['comments', 'author', userId] as const,
};

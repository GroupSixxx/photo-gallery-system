import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type ShareResourceType = 'ALBUM' | 'MEDIA';
export type SharePermission = 'VIEW' | 'COMMENT' | 'EDIT';
export type ShareStatus = 'active' | 'expired' | 'revoked';
export type ShareStatusFilter = ShareStatus | 'all';

export interface ShareDto {
  id: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  recipientUserId: string | null;
  recipientEmail: string | null;
  permission: SharePermission;
  isPublic: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  status: ShareStatus;
}

export interface CreateShareResult extends ShareDto {
  shareToken?: string;
}

export interface PublicShareResolutionDto {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  permission: SharePermission;
  isPublic: true;
  expiresAt: string | null;
}

export interface ListSharesParams {
  resourceType?: ShareResourceType;
  resourceId?: string;
  status?: ShareStatusFilter;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'updatedAt';
  sortOrder?: 'asc' | 'desc';
}

export interface ShareListResponse {
  data: ShareDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateShareInput {
  resourceType: ShareResourceType;
  resourceId: string;
  permission: SharePermission;
  isPublic: boolean;
  recipientEmail?: string | null;
  expiresAt?: string | null;
}

export interface UpdateShareInput {
  permission?: SharePermission;
  expiresAt?: string | null;
}

export const sharingApi = {
  async createShare(input: CreateShareInput): Promise<CreateShareResult> {
    const body: Record<string, unknown> = {
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      permission: input.permission,
      isPublic: input.isPublic,
    };
    if (!input.isPublic && input.recipientEmail) {
      body.recipientEmail = input.recipientEmail;
    }
    if (input.expiresAt !== undefined) {
      body.expiresAt = input.expiresAt;
    }
    const response = await httpClient.post<DataResponse<CreateShareResult>>(
      '/sharing/shares',
      { body },
    );
    return response.data;
  },

  listOutgoing(params: ListSharesParams = {}): Promise<ShareListResponse> {
    const query: QueryParams = {
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      status: params.status,
      page: params.page,
      pageSize: params.pageSize,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    };
    return httpClient.get<ShareListResponse>('/sharing/shares', { query });
  },

  listIncoming(params: ListSharesParams = {}): Promise<ShareListResponse> {
    const query: QueryParams = {
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      status: params.status,
      page: params.page,
      pageSize: params.pageSize,
      sortBy: params.sortBy,
      sortOrder: params.sortOrder,
    };
    return httpClient.get<ShareListResponse>('/sharing/shares/incoming', { query });
  },

  async updateShare(shareId: string, input: UpdateShareInput): Promise<ShareDto> {
    const response = await httpClient.patch<DataResponse<ShareDto>>(
      `/sharing/shares/${encodeURIComponent(shareId)}`,
      { body: input },
    );
    return response.data;
  },

  async revokeShare(shareId: string): Promise<ShareDto> {
    const response = await httpClient.delete<DataResponse<ShareDto>>(
      `/sharing/shares/${encodeURIComponent(shareId)}`,
    );
    return response.data;
  },

  async resolvePublicShare(shareToken: string): Promise<PublicShareResolutionDto> {
    const response = await httpClient.post<DataResponse<PublicShareResolutionDto>>(
      '/sharing/public/resolve',
      {
        body: { shareToken },
        auth: false,
      },
    );
    return response.data;
  },
};

export const sharingQueryKeys = {
  all: ['sharing'] as const,
  outgoing: (params: ListSharesParams) => ['sharing', 'outgoing', params] as const,
  incoming: (params: ListSharesParams) => ['sharing', 'incoming', params] as const,
  publicResolve: (shareToken: string) => ['sharing', 'public', shareToken] as const,
};

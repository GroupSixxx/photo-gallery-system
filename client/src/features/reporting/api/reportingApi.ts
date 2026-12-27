import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export interface UserSummaryDto {
  userId: string;
  albumCount: number;
  mediaCount: number;
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  failedProcessingCount: number;
  commentCount: number;
  activeShareCount: number;
  notificationSentCount: number;
  notificationFailCount: number;
  mediaViewCount?: number;
  mediaDownloadCount?: number;
  albumViewCount?: number;
  updatedAt: string | null;
}

export interface StorageMimeBreakdown {
  mimeType: string;
  count: number;
  originalStorageBytes: number;
}

export interface StorageStatusBreakdown {
  status: string;
  count: number;
}

export interface AlbumPurposeBreakdown {
  purpose: string;
  albumCount: number;
  viewCount: number;
}

export interface StorageBreakdownDto {
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  byMimeType: StorageMimeBreakdown[];
  byStatus: StorageStatusBreakdown[];
  byAlbumPurpose?: AlbumPurposeBreakdown[];
}

export interface AdminOverviewDto {
  totalUsers: number;
  totalAlbums: number;
  totalMedia: number;
  totalOriginalStorageBytes: number;
  totalVariantStorageBytes: number;
  totalStorageBytes: number;
  totalViews: number;
  totalDownloads: number;
  totalActiveShares: number;
  totalComments: number;
  totalFailedProcessing: number;
  byAlbumPurpose: AlbumPurposeBreakdown[];
}

export interface DailyActivityItem {
  date: string;
  category: string;
  count: number;
}

export interface ActivityParams {
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface ActivityListResponse {
  data: DailyActivityItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const reportingApi = {
  async getSummary(): Promise<UserSummaryDto> {
    const response = await httpClient.get<DataResponse<UserSummaryDto>>('/reports/summary');
    return response.data;
  },

  async getStorage(): Promise<StorageBreakdownDto> {
    const response = await httpClient.get<DataResponse<StorageBreakdownDto>>('/reports/storage');
    return response.data;
  },

  async getAdminOverview(): Promise<AdminOverviewDto> {
    const response = await httpClient.get<DataResponse<AdminOverviewDto>>(
      '/reports/admin/overview',
    );
    return response.data;
  },

  getActivity(params: ActivityParams = {}): Promise<ActivityListResponse> {
    const query: QueryParams = {
      from: params.from || undefined,
      to: params.to || undefined,
      page: params.page,
      limit: params.limit,
    };
    return httpClient.get<ActivityListResponse>('/reports/activity', { query });
  },

  exportReport(format: 'xlsx' | 'csv', params: { from?: string; to?: string } = {}): Promise<Blob> {
    const query: QueryParams = {
      format,
      from: params.from || undefined,
      to: params.to || undefined,
    };
    return httpClient.fetchBlob('/reports/export', { query });
  },
};

export const reportingQueryKeys = {
  all: ['reporting'] as const,
  summary: () => ['reporting', 'summary'] as const,
  storage: () => ['reporting', 'storage'] as const,
  adminOverview: () => ['reporting', 'admin-overview'] as const,
  activity: (params: ActivityParams) => ['reporting', 'activity', params] as const,
};

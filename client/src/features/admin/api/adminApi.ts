import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
export type UserRole = 'USER' | 'ADMIN';

export interface AdminUserSummaryDto {
  totalUsers: number;
  verifiedUsers: number;
  adminUsers: number;
  loggedInUsers: number;
  activeSessions: number;
  suspendedUsers: number;
  disabledUsers: number;
}

export interface AdminUserItemDto {
  id: string;
  email: string;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  activeSessionCount: number;
  isOnline: boolean;
  lastActiveAt: string | null;
}

export interface AdminUsersResponse {
  data: AdminUserItemDto[];
  summary: AdminUserSummaryDto;
}

export interface AdminPerUserStatDto {
  userId: string;
  albumCount: number;
  mediaCount: number;
  originalStorageBytes: number;
  variantStorageBytes: number;
  totalStorageBytes: number;
  mediaViewCount: number;
  albumViewCount: number;
  totalViews: number;
  downloads: number;
  activeShares: number;
  comments: number;
  failedProcessing: number;
  notificationsSent: number;
  notificationsFailed: number;
  exportsCount: number;
  updatedAt: string;
}

export interface AdminOverviewDto {
  totalUsers: number;
  totalAlbums: number;
  totalMedia: number;
  totalOriginalStorageBytes: number;
  totalVariantStorageBytes: number;
  totalStorageBytes: number;
  totalViews: number;
  totalMediaViews: number;
  totalAlbumViews: number;
  totalDownloads: number;
  totalActiveShares: number;
  totalComments: number;
  totalFailedProcessing: number;
  totalNotificationsSent: number;
  totalNotificationsFailed: number;
  totalExports: number;
  exportsByFormat: Array<{ format: string; count: number }>;
  mediaByMimeType: Array<{ mimeType: string; count: number; originalStorageBytes: number }>;
  mediaByStatus: Array<{ status: string; count: number }>;
  byAlbumPurpose: Array<{ purpose: string; albumCount: number; viewCount: number }>;
  recentDailyActivity: Array<{
    date: string;
    uploads: number;
    views: number;
    downloads: number;
    comments: number;
    shares: number;
    total: number;
  }>;
  perUserStats: AdminPerUserStatDto[];
}

export const adminApi = {
  listUsers(params: { search?: string; role?: UserRole; status?: AccountStatus } = {}): Promise<AdminUsersResponse> {
    const query: QueryParams = {
      search: params.search || undefined,
      role: params.role || undefined,
      status: params.status || undefined,
    };
    return httpClient.get<AdminUsersResponse>('/auth/admin/users', { query });
  },

  updateUserStatus(userId: string, accountStatus: AccountStatus) {
    return httpClient.patch<DataResponse<{ id: string; accountStatus: AccountStatus; revokedSessions: number }>>(
      `/auth/admin/users/${encodeURIComponent(userId)}/status`,
      { body: { accountStatus } },
    );
  },

  updateUserRole(userId: string, role: UserRole) {
    return httpClient.patch<DataResponse<{ id: string; role: UserRole }>>(
      `/auth/admin/users/${encodeURIComponent(userId)}/role`,
      { body: { role } },
    );
  },

  revokeUserSessions(userId: string) {
    return httpClient.post<DataResponse<{ userId: string; revokedSessions: number }>>(
      `/auth/admin/users/${encodeURIComponent(userId)}/revoke-sessions`,
    );
  },

  async getSystemOverview(): Promise<AdminOverviewDto> {
    const response = await httpClient.get<DataResponse<AdminOverviewDto>>(
      '/reports/admin/overview',
    );
    return response.data;
  },

  exportSystemReport(format: 'xlsx' | 'csv'): Promise<Blob> {
    return httpClient.fetchBlob('/reports/admin/export', { query: { format } });
  },
};

export const adminQueryKeys = {
  all: ['admin'] as const,
  users: () => ['admin', 'users'] as const,
  overview: () => ['admin', 'overview'] as const,
};

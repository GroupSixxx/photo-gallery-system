import { httpClient, type QueryParams } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export type NotificationStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
export type NotificationChannel = 'EMAIL' | 'IN_APP';

export interface NotificationDto {
  notificationId: string;
  userId: string;
  channel: NotificationChannel | string;
  type: string;
  title: string;
  bodyPreview: string;
  sourceEventId: string;
  sourceEventType: string;
  status: NotificationStatus | string;
  readAt: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface ListNotificationsParams {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
}

export interface NotificationListResponse {
  data: NotificationDto[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export const notificationsApi = {
  list(params: ListNotificationsParams = {}): Promise<NotificationListResponse> {
    const query: QueryParams = {
      page: params.page,
      limit: params.limit,
      unreadOnly: params.unreadOnly === undefined ? undefined : String(params.unreadOnly),
    };
    return httpClient.get<NotificationListResponse>('/notifications', { query });
  },

  async markRead(notificationId: string): Promise<NotificationDto> {
    const response = await httpClient.patch<DataResponse<NotificationDto>>(
      `/notifications/${encodeURIComponent(notificationId)}/read`,
    );
    return response.data;
  },
};

export const notificationQueryKeys = {
  all: ['notifications'] as const,
  list: (params: { page: number; limit: number; unreadOnly: boolean }) =>
    ['notifications', 'list', params] as const,
  unreadCount: ['notifications', 'unread-count'] as const,
};

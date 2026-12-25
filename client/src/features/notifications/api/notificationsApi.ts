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

  async markAllRead(): Promise<void> {
    // Collect IDs before marking so unread pagination does not shift under us.
    const ids = new Set<string>();
    const first = await notificationsApi.list({ page: 1, limit: 100, unreadOnly: true });
    first.data.forEach((item) => ids.add(item.notificationId));
    for (let page = 2; page <= first.meta.totalPages; page += 1) {
      const result = await notificationsApi.list({ page, limit: 100, unreadOnly: true });
      result.data.forEach((item) => ids.add(item.notificationId));
    }
    const pending = [...ids];
    let failure: unknown;
    for (let offset = 0; offset < pending.length; offset += 10) {
      const results = await Promise.allSettled(pending.slice(offset, offset + 10).map(
        (id) => notificationsApi.markRead(id),
      ));
      for (const result of results) {
        if (result.status === 'rejected') failure = result.reason;
      }
    }
    if (failure) throw failure;
  },
};

export const notificationQueryKeys = {
  all: ['notifications'] as const,
  list: (params: { page: number; limit: number; unreadOnly: boolean }) =>
    ['notifications', 'list', params] as const,
  unreadCount: ['notifications', 'unread-count'] as const,
};

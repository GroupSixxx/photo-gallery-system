import { useQuery } from '@tanstack/react-query';
import { notificationQueryKeys, notificationsApi } from '../api/notificationsApi';

export function useUnreadNotifications() {
  return useQuery({
    queryKey: notificationQueryKeys.unreadCount,
    queryFn: () => notificationsApi.list({ page: 1, limit: 1, unreadOnly: true }),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, CheckCheck, Mail, RefreshCw } from 'lucide-react';
import { getErrorMessage } from '@/shared/types/api';
import { formatDateTime } from '@/shared/lib/format';
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Skeleton,
  Tabs,
  useToast,
  type BadgeVariant,
} from '@/shared/ui';
import {
  notificationQueryKeys,
  notificationsApi,
  type NotificationDto,
} from '../api/notificationsApi';
import { useUnreadNotifications } from '../hooks/useUnreadNotifications';

const PAGE_SIZE = 10;

function statusBadgeVariant(status: string): BadgeVariant {
  if (status === 'SENT') return 'success';
  if (status === 'PENDING') return 'warning';
  if (status === 'FAILED') return 'danger';
  return 'neutral';
}

function NotificationItem({
  notification,
  onMarkRead,
  marking,
  disabled,
}: {
  notification: NotificationDto;
  onMarkRead: (id: string) => void;
  marking: boolean;
  disabled: boolean;
}): React.JSX.Element {
  const unread = notification.readAt === null;
  const ChannelIcon = notification.channel === 'EMAIL' ? Mail : Bell;

  return (
    <li
      className={`flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start ${
        unread ? 'bg-brand-50/40' : 'bg-white'
      }`}
    >
      <span
        className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
          unread ? 'bg-brand-100 text-brand-700' : 'bg-slate-100 text-slate-500'
        }`}
        aria-hidden="true"
      >
        <ChannelIcon className="h-4 w-4" />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className={`text-sm ${unread ? 'font-semibold text-slate-900' : 'font-medium text-slate-700'}`}>
            {notification.title}
          </h3>
          {unread ? <Badge variant="brand">Unread</Badge> : null}
          <Badge variant={statusBadgeVariant(notification.status)}>{notification.status}</Badge>
        </div>
        <p className="mt-1 whitespace-pre-line text-sm text-slate-600">{notification.bodyPreview}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>{formatDateTime(notification.createdAt)}</span>
          <span aria-hidden="true">·</span>
          <span>Type: {notification.type}</span>
          <span aria-hidden="true">·</span>
          <span>Channel: {notification.channel}</span>
        </div>
      </div>

      {unread ? (
        <Button
          variant="outline"
          size="sm"
          loading={marking}
          disabled={disabled}
          onClick={() => onMarkRead(notification.notificationId)}
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          Mark as read
        </Button>
      ) : (
        <span className="hidden text-xs text-slate-400 sm:inline">Read</span>
      )}
    </li>
  );
}

export function NotificationsPage(): React.JSX.Element {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [page, setPage] = useState(1);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const unreadOnly = filter === 'unread';
  const listParams = { page, limit: PAGE_SIZE, unreadOnly };

  const listQuery = useQuery({
    queryKey: notificationQueryKeys.list(listParams),
    queryFn: () => notificationsApi.list(listParams),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });

  const unreadCountQuery = useUnreadNotifications();

  const markAllMutation = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.all });
    },
    onSuccess: () => toast({ title: 'All notifications marked as read', variant: 'success' }),
    onError: (error) => toast({
      title: 'Could not mark all notifications as read',
      description: getErrorMessage(error),
      variant: 'error',
    }),
  });

  const markReadMutation = useMutation({
    mutationFn: (notificationId: string) => notificationsApi.markRead(notificationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.all });
    },
    onError: (error) => {
      toast({
        title: 'Could not mark notification as read',
        description: getErrorMessage(error),
        variant: 'error',
      });
    },
  });

  const unreadCount = unreadCountQuery.data?.meta.total ?? 0;
  const notifications = listQuery.data?.data ?? [];
  const totalPages = listQuery.data?.meta.totalPages ?? 0;

  function handleFilterChange(next: string): void {
    setFilter(next === 'unread' ? 'unread' : 'all');
    setPage(1);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notifications"
        description="Updates about shares, comments, and album activity."
        actions={
          <>
          <Button
            variant="outline"
            size="sm"
            disabled={unreadCount === 0 || markReadMutation.isPending}
            loading={markAllMutation.isPending}
            onClick={() => markAllMutation.mutate()}
          >
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
            Mark all as read
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void listQuery.refetch()}
            loading={listQuery.isFetching}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
          </>
        }
      />

      <Tabs
        aria-label="Notification filters"
        activeId={filter}
        onChange={handleFilterChange}
        tabs={[
          { id: 'all', label: 'All' },
          { id: 'unread', label: `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}` },
        ]}
      />

      <div className="pt-4">
        {listQuery.isLoading ? (
          <Card>
            <CardContent className="space-y-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="flex gap-3">
                  <Skeleton className="h-9 w-9 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-full" />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : listQuery.isError ? (
          <ErrorState
            title="Unable to load notifications"
            message={getErrorMessage(listQuery.error)}
            onRetry={() => void listQuery.refetch()}
          />
        ) : notifications.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" aria-hidden="true" />}
            title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
            description={
              unreadOnly
                ? 'You are all caught up.'
                : 'When someone shares an album or comments on your media, updates will appear here.'
            }
          />
        ) : (
          <Card>
            <ul className="divide-y divide-slate-100">
              {notifications.map((notification) => (
                <NotificationItem
                  key={notification.notificationId}
                  notification={notification}
                  marking={
                    markReadMutation.isPending &&
                    markReadMutation.variables === notification.notificationId
                  }
                  disabled={markAllMutation.isPending}
                  onMarkRead={(id) => markReadMutation.mutate(id)}
                />
              ))}
            </ul>
          </Card>
        )}

        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} className="mt-6" />
      </div>
    </div>
  );
}

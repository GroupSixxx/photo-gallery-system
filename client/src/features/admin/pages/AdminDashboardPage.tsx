import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Bell,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Images,
  LogOut,
  MessageSquare,
  Printer,
  RefreshCw,
  Search,
  Share2,
  ShieldOff,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { formatBytes, formatDate, formatDateTime } from '@/shared/lib/format';
import { getErrorMessage } from '@/shared/types/api';
import { cn } from '@/shared/lib/cn';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  Input,
  PageHeader,
  Skeleton,
  useToast,
} from '@/shared/ui';
import { chartTheme } from '@/features/reporting/components/chartTheme';
import {
  adminApi,
  adminQueryKeys,
  type AccountStatus,
  type AdminPerUserStatDto,
  type AdminUserItemDto,
  type UserRole,
} from '../api/adminApi';

type AdminTab = 'overview' | 'users' | 'analytics';
type UserFilter = 'all' | 'online' | 'admin' | 'user' | 'suspended' | 'disabled';

interface PendingAction {
  type: 'status' | 'role' | 'revoke';
  user: AdminUserItemDto;
  nextStatus?: AccountStatus;
  nextRole?: UserRole;
}

const PURPOSE_LABELS: Record<string, string> = {
  EXHIBITION: 'Exhibition',
  WEDDING: 'Wedding',
  FRIENDS: 'Friends',
  INDIVIDUAL: 'Individual',
  GROUP: 'Group',
  OTHER: 'Other',
};

function formatPurpose(value: string): string {
  return PURPOSE_LABELS[value] ?? value;
}

export function AdminDashboardPage(): React.JSX.Element {
  const { user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab');
  const activeTab: AdminTab =
    rawTab === 'users' || rawTab === 'analytics' ? rawTab : 'overview';

  const [search, setSearch] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [exporting, setExporting] = useState<'xlsx' | 'csv' | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const usersQuery = useQuery({
    queryKey: adminQueryKeys.users(),
    queryFn: () => adminApi.listUsers(),
  });

  const overviewQuery = useQuery({
    queryKey: adminQueryKeys.overview(),
    queryFn: () => adminApi.getSystemOverview(),
  });

  const statusMutation = useMutation({
    mutationFn: ({ userId, status }: { userId: string; status: AccountStatus }) =>
      adminApi.updateUserStatus(userId, status),
    onSuccess: (res, vars) => {
      toast({
        title: `User status updated to ${vars.status}`,
        description:
          res.data.revokedSessions > 0
            ? `${res.data.revokedSessions} active session(s) revoked.`
            : undefined,
        variant: 'success',
      });
      setPendingAction(null);
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.users() });
    },
    onError: (err) => {
      toast({
        title: 'Could not update user status',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: UserRole }) =>
      adminApi.updateUserRole(userId, role),
    onSuccess: (_res, vars) => {
      toast({ title: `User role updated to ${vars.role}`, variant: 'success' });
      setPendingAction(null);
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.users() });
    },
    onError: (err) => {
      toast({
        title: 'Could not update user role',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (userId: string) => adminApi.revokeUserSessions(userId),
    onSuccess: (res) => {
      toast({
        title: 'Sessions revoked',
        description: `${res.data.revokedSessions} active session(s) signed out.`,
        variant: 'success',
      });
      setPendingAction(null);
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.users() });
    },
    onError: (err) => {
      toast({
        title: 'Could not revoke sessions',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const statsByUserId = useMemo(() => {
    const map = new Map<string, AdminPerUserStatDto>();
    for (const s of overviewQuery.data?.perUserStats ?? []) {
      map.set(s.userId, s);
    }
    return map;
  }, [overviewQuery.data?.perUserStats]);

  const allUsers = useMemo(() => usersQuery.data?.data ?? [], [usersQuery.data?.data]);
  const loggedInUsers = useMemo(
    () => allUsers.filter((u) => u.isOnline),
    [allUsers],
  );

  const filteredUsers = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allUsers.filter((u) => {
      if (needle && !u.email.toLowerCase().includes(needle)) return false;
      if (userFilter === 'online' && !u.isOnline) return false;
      if (userFilter === 'admin' && u.role !== 'ADMIN') return false;
      if (userFilter === 'user' && u.role !== 'USER') return false;
      if (userFilter === 'suspended' && u.accountStatus !== 'SUSPENDED') return false;
      if (userFilter === 'disabled' && u.accountStatus !== 'DISABLED') return false;
      return true;
    });
  }, [allUsers, search, userFilter]);

  function setTab(tab: AdminTab): void {
    const next = new URLSearchParams(searchParams);
    if (tab === 'overview') {
      next.delete('tab');
    } else {
      next.set('tab', tab);
    }
    setSearchParams(next, { replace: true });
  }

  function handleRefresh(): void {
    void queryClient.invalidateQueries({ queryKey: adminQueryKeys.all });
  }

  async function handleExport(format: 'xlsx' | 'csv'): Promise<void> {
    setExporting(format);
    try {
      const blob = await adminApi.exportSystemReport(format);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `system-analytics.${format}`;
      link.click();
      URL.revokeObjectURL(url);
      toast({
        title: format === 'xlsx' ? 'System Excel report downloaded' : 'System CSV report downloaded',
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.overview() });
    } catch (err) {
      toast({
        title: 'Export failed',
        description: getErrorMessage(err),
        variant: 'error',
      });
    } finally {
      setExporting(null);
    }
  }

  function confirmPendingAction(): void {
    if (!pendingAction) return;
    if (pendingAction.type === 'status' && pendingAction.nextStatus) {
      statusMutation.mutate({
        userId: pendingAction.user.id,
        status: pendingAction.nextStatus,
      });
    } else if (pendingAction.type === 'role' && pendingAction.nextRole) {
      roleMutation.mutate({
        userId: pendingAction.user.id,
        role: pendingAction.nextRole,
      });
    } else if (pendingAction.type === 'revoke') {
      revokeMutation.mutate(pendingAction.user.id);
    }
  }

  const isRefreshing = usersQuery.isFetching || overviewQuery.isFetching;
  const userSummary = usersQuery.data?.summary;
  const overview = overviewQuery.data;

  const kpiTiles = overview
    ? [
        {
          label: 'Total users',
          value: (userSummary?.totalUsers ?? overview.totalUsers).toLocaleString(),
          sublabel: userSummary
            ? `${userSummary.verifiedUsers} verified · ${userSummary.adminUsers} admin`
            : undefined,
          icon: Users,
          tone: 'bg-brand-50 text-brand-700',
        },
        {
          label: 'Logged in now',
          value: (userSummary?.loggedInUsers ?? 0).toLocaleString(),
          sublabel: `${userSummary?.activeSessions ?? 0} active session(s)`,
          icon: UserCheck,
          tone: 'bg-emerald-50 text-emerald-700',
        },
        {
          label: 'Total media',
          value: overview.totalMedia.toLocaleString(),
          icon: Images,
          tone: 'bg-gallery-blue-light text-gallery-blue',
        },
        {
          label: 'Total albums',
          value: overview.totalAlbums.toLocaleString(),
          icon: FolderOpen,
          tone: 'bg-sky-50 text-sky-700',
        },
        {
          label: 'Total storage',
          value: formatBytes(overview.totalStorageBytes),
          sublabel: `${formatBytes(overview.totalOriginalStorageBytes)} orig · ${formatBytes(overview.totalVariantStorageBytes)} var`,
          icon: HardDrive,
          tone: 'bg-emerald-50 text-emerald-700',
        },
        {
          label: 'Total views',
          value: overview.totalViews.toLocaleString(),
          sublabel: `${overview.totalMediaViews.toLocaleString()} photos · ${overview.totalAlbumViews.toLocaleString()} albums`,
          icon: Eye,
          tone: 'bg-gallery-blue-light text-gallery-blue',
        },
        {
          label: 'Total downloads',
          value: overview.totalDownloads.toLocaleString(),
          icon: Download,
          tone: 'bg-brand-50 text-brand-700',
        },
        {
          label: 'Report exports',
          value: overview.totalExports.toLocaleString(),
          sublabel:
            overview.exportsByFormat.length > 0
              ? overview.exportsByFormat.map((e) => `${e.count} ${e.format.toUpperCase()}`).join(' · ')
              : 'No exports yet',
          icon: FileDown,
          tone: 'bg-amber-50 text-amber-700',
        },
        {
          label: 'Active shares',
          value: overview.totalActiveShares.toLocaleString(),
          icon: Share2,
          tone: 'bg-sky-50 text-sky-700',
        },
        {
          label: 'Total comments',
          value: overview.totalComments.toLocaleString(),
          icon: MessageSquare,
          tone: 'bg-gallery-yellow-light text-amber-800',
        },
        {
          label: 'Notifications sent',
          value: overview.totalNotificationsSent.toLocaleString(),
          sublabel:
            overview.totalNotificationsFailed > 0
              ? `${overview.totalNotificationsFailed} failed`
              : undefined,
          icon: Bell,
          tone: 'bg-amber-50 text-amber-700',
        },
        {
          label: 'Failed processing',
          value: overview.totalFailedProcessing.toLocaleString(),
          icon: AlertTriangle,
          tone:
            overview.totalFailedProcessing > 0
              ? 'bg-rose-50 text-rose-700'
              : 'bg-slate-100 text-slate-600',
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        className="gallery-intro rounded-[2rem] border border-brand-100 p-6 sm:p-8"
        title="Admin Console"
        description="Manage user accounts, monitor active sessions, and inspect platform-wide analytics and exports."
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button
              variant="outline"
              size="sm"
              loading={exporting === 'xlsx'}
              onClick={() => void handleExport('xlsx')}
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              Export Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={exporting === 'csv'}
              onClick={() => void handleExport('csv')}
            >
              <FileDown className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              Export PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefresh}
              loading={isRefreshing}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
          </div>
        }
      />

      {usersQuery.isError ? (
        <ErrorState
          title="Unable to load user directory"
          message={getErrorMessage(usersQuery.error)}
          onRetry={() => void usersQuery.refetch()}
        />
      ) : null}

      {overviewQuery.isError ? (
        <ErrorState
          title="Unable to load system analytics"
          message={getErrorMessage(overviewQuery.error)}
          onRetry={() => void overviewQuery.refetch()}
        />
      ) : null}

      {activeTab === 'overview' ? (
        <div className="space-y-6">
          {overviewQuery.isLoading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-28 w-full rounded-xl" />
              ))}
            </div>
          ) : overview ? (
            <section aria-label="System KPIs">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {kpiTiles.map((tile) => {
                  const Icon = tile.icon;
                  return (
                    <Card key={tile.label}>
                      <CardContent className="flex items-start gap-4 p-6">
                        <span
                          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${tile.tone}`}
                        >
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                            {tile.label}
                          </p>
                          <p className="mt-1 text-3xl font-semibold tracking-tight text-slate-900">
                            {tile.value}
                          </p>
                          {tile.sublabel ? (
                            <p className="mt-1 text-xs text-slate-500">{tile.sublabel}</p>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Recent system activity</CardTitle>
                <CardDescription>Daily uploads, views, downloads, shares, and comments across all users.</CardDescription>
              </CardHeader>
              <CardContent>
                {overview?.recentDailyActivity && overview.recentDailyActivity.length > 0 ? (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.recentDailyActivity}>
                        <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
                        <XAxis dataKey="date" tick={{ fill: chartTheme.text, fontSize: 12 }} />
                        <YAxis allowDecimals={false} tick={{ fill: chartTheme.text, fontSize: 12 }} />
                        <Tooltip contentStyle={chartTheme.tooltip} />
                        <Legend />
                        <Bar dataKey="uploads" name="Uploads" fill={chartTheme.green} radius={[4, 4, 0, 0]} />
                        <Bar dataKey="views" name="Views" fill={chartTheme.blue} radius={[4, 4, 0, 0]} />
                        <Bar dataKey="downloads" name="Downloads" fill={chartTheme.yellow} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-slate-500">
                    No activity recorded yet.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>Logged-in users</CardTitle>
                  <Badge variant="success">{loggedInUsers.length} active</Badge>
                </div>
                <CardDescription>Accounts with at least one active, non-revoked session.</CardDescription>
              </CardHeader>
              <CardContent>
                {usersQuery.isLoading ? (
                  <Skeleton className="h-40 w-full" />
                ) : loggedInUsers.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500">
                    No active user sessions found.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {loggedInUsers.slice(0, 6).map((u) => (
                      <li key={u.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar name={u.email} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">{u.email}</p>
                            <p className="text-xs text-slate-500">
                              {u.activeSessionCount} session(s)
                              {u.lastActiveAt ? ` · ${formatDateTime(u.lastActiveAt)}` : ''}
                            </p>
                          </div>
                        </div>
                        <Badge variant={u.role === 'ADMIN' ? 'brand' : 'neutral'}>{u.role}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
                {loggedInUsers.length > 6 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-4 w-full"
                    onClick={() => setTab('users')}
                  >
                    View all users
                  </Button>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {activeTab === 'users' ? (
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <CardTitle>User directory</CardTitle>
                <CardDescription>
                  All registered accounts, active login sessions, storage/engagement usage, and access controls.
                </CardDescription>
              </div>
              <div className="relative w-full lg:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by email…"
                  className="pl-9"
                  aria-label="Search users by email"
                />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {(
                [
                  { id: 'all', label: `All (${allUsers.length})` },
                  { id: 'online', label: `Logged in (${userSummary?.loggedInUsers ?? 0})` },
                  { id: 'admin', label: `Admin (${userSummary?.adminUsers ?? 0})` },
                  { id: 'user', label: `User (${Math.max(0, (userSummary?.totalUsers ?? 0) - (userSummary?.adminUsers ?? 0))})` },
                  { id: 'suspended', label: `Suspended (${userSummary?.suspendedUsers ?? 0})` },
                  { id: 'disabled', label: `Disabled (${userSummary?.disabledUsers ?? 0})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setUserFilter(pill.id)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    userFilter === pill.id
                      ? 'border-brand-700 bg-brand-700 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-brand-300 hover:text-brand-700',
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent>
            {usersQuery.isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-lg" />
                ))}
              </div>
            ) : filteredUsers.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">
                No users match your current filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead>
                    <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="py-3 pr-4">User</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">Role</th>
                      <th className="px-3 py-3">Sessions</th>
                      <th className="px-3 py-3">Usage</th>
                      <th className="px-3 py-3">Engagement</th>
                      <th className="px-3 py-3">Joined</th>
                      <th className="py-3 pl-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredUsers.map((u) => {
                      const stats = statsByUserId.get(u.id);
                      const isSelf = currentUser?.id === u.id;
                      return (
                        <tr key={u.id} className="align-middle hover:bg-slate-50/70">
                          <td className="py-3 pr-4">
                            <div className="flex items-center gap-3">
                              <Avatar name={u.email} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="max-w-[220px] truncate font-medium text-slate-900">
                                    {u.email}
                                  </span>
                                  {isSelf ? <Badge variant="neutral">You</Badge> : null}
                                </div>
                                <p className="text-xs text-slate-500">
                                  {u.emailVerified ? 'Verified' : 'Unverified'}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex flex-col items-start gap-1">
                              <Badge
                                variant={
                                  u.accountStatus === 'ACTIVE'
                                    ? 'success'
                                    : u.accountStatus === 'SUSPENDED'
                                      ? 'warning'
                                      : 'danger'
                                }
                              >
                                {u.accountStatus}
                              </Badge>
                              {u.isOnline ? (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                                  Online
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">Offline</span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <Badge variant={u.role === 'ADMIN' ? 'brand' : 'neutral'}>
                              {u.role}
                            </Badge>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            <p className="font-medium text-slate-900">
                              {u.activeSessionCount} active
                            </p>
                            <p className="text-slate-500">
                              {u.lastActiveAt ? formatDateTime(u.lastActiveAt) : 'Never'}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            <p className="font-medium text-slate-900">
                              {stats ? `${stats.mediaCount} photos · ${stats.albumCount} albums` : '0 photos · 0 albums'}
                            </p>
                            <p className="text-slate-500">
                              {formatBytes(stats?.totalStorageBytes ?? 0)}
                            </p>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600">
                            <p className="font-medium text-slate-900">
                              {stats?.totalViews ?? 0} views · {stats?.downloads ?? 0} downloads
                            </p>
                            <p className="text-slate-500">
                              {stats?.exportsCount ?? 0} exports · {stats?.activeShares ?? 0} shares
                            </p>
                          </td>
                          <td className="px-3 py-3 text-xs text-slate-600 whitespace-nowrap">
                            {formatDate(u.createdAt)}
                          </td>
                          <td className="py-3 pl-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {!isSelf ? (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    title={u.role === 'ADMIN' ? 'Demote to USER' : 'Promote to ADMIN'}
                                    onClick={() =>
                                      setPendingAction({
                                        type: 'role',
                                        user: u,
                                        nextRole: u.role === 'ADMIN' ? 'USER' : 'ADMIN',
                                      })
                                    }
                                  >
                                    <UserCog className="h-3.5 w-3.5" aria-hidden="true" />
                                    {u.role === 'ADMIN' ? 'Make user' : 'Make admin'}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    title={
                                      u.accountStatus === 'ACTIVE'
                                        ? 'Suspend account'
                                        : 'Reactivate account'
                                    }
                                    onClick={() =>
                                      setPendingAction({
                                        type: 'status',
                                        user: u,
                                        nextStatus:
                                          u.accountStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE',
                                      })
                                    }
                                  >
                                    {u.accountStatus === 'ACTIVE' ? (
                                      <>
                                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                                        Suspend
                                      </>
                                    ) : (
                                      <>
                                        <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                        Activate
                                      </>
                                    )}
                                  </Button>
                                </>
                              ) : null}
                              {u.activeSessionCount > 0 ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  title="Sign out all active sessions"
                                  onClick={() => setPendingAction({ type: 'revoke', user: u })}
                                >
                                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                                  Sign out
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'analytics' && overview ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Albums & views by purpose</CardTitle>
                <CardDescription>Distribution of album categories across the entire system.</CardDescription>
              </CardHeader>
              <CardContent>
                {overview.byAlbumPurpose.length > 0 ? (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={overview.byAlbumPurpose.map((p) => ({
                          ...p,
                          label: formatPurpose(p.purpose),
                        }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} />
                        <XAxis dataKey="label" tick={{ fill: chartTheme.text, fontSize: 12 }} />
                        <YAxis allowDecimals={false} tick={{ fill: chartTheme.text, fontSize: 12 }} />
                        <Tooltip contentStyle={chartTheme.tooltip} />
                        <Legend />
                        <Bar dataKey="albumCount" name="Albums" fill={chartTheme.green} radius={[6, 6, 0, 0]} />
                        <Bar dataKey="viewCount" name="Views" fill={chartTheme.blue} radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-slate-500">No albums yet.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Storage by file format</CardTitle>
                <CardDescription>Original storage bytes grouped by MIME type.</CardDescription>
              </CardHeader>
              <CardContent>
                {overview.mediaByMimeType.length > 0 ? (
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={overview.mediaByMimeType}
                          dataKey="originalStorageBytes"
                          nameKey="mimeType"
                          cx="50%"
                          cy="50%"
                          outerRadius={95}
                          label={(entry) => String(entry.name ?? '').replace('image/', '').toUpperCase()}
                        >
                          {overview.mediaByMimeType.map((entry, idx) => (
                            <Cell
                              key={entry.mimeType}
                              fill={chartTheme.palette[idx % chartTheme.palette.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value) => formatBytes(Number(value ?? 0))}
                          contentStyle={chartTheme.tooltip}
                        />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <p className="py-12 text-center text-sm text-slate-500">No media stored yet.</p>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Processing status breakdown</CardTitle>
                <CardDescription>Live image processing state across all uploaded media.</CardDescription>
              </CardHeader>
              <CardContent>
                {overview.mediaByStatus.length > 0 ? (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {overview.mediaByStatus.map((s) => (
                      <li key={s.status} className="flex items-center justify-between py-2.5">
                        <Badge
                          variant={
                            s.status === 'READY'
                              ? 'success'
                              : s.status === 'FAILED'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {s.status}
                        </Badge>
                        <span className="font-semibold text-slate-900">
                          {s.count.toLocaleString()} item(s)
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-8 text-center text-sm text-slate-500">No media items yet.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Report exports summary</CardTitle>
                <CardDescription>Tracked downloads of Excel and CSV analytics reports.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="mb-4 flex items-baseline justify-between">
                  <span className="text-sm text-slate-600">Total report exports</span>
                  <span className="text-2xl font-bold text-slate-900">
                    {overview.totalExports.toLocaleString()}
                  </span>
                </div>
                {overview.exportsByFormat.length > 0 ? (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {overview.exportsByFormat.map((entry) => (
                      <li key={entry.format} className="flex items-center justify-between py-2">
                        <Badge variant="brand">{entry.format.toUpperCase()}</Badge>
                        <span className="font-semibold text-slate-900">
                          {entry.count.toLocaleString()} download(s)
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">
                    No exports logged yet. Export counts increment automatically whenever any user or admin downloads a CSV or Excel report.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Daily system activity</CardTitle>
              <CardDescription>Last 30 active days aggregated across all accounts (UTC).</CardDescription>
            </CardHeader>
            <CardContent>
              {overview.recentDailyActivity.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead>
                      <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <th className="py-2.5 pr-4">Date (UTC)</th>
                        <th className="px-3 py-2.5 text-right">Uploads</th>
                        <th className="px-3 py-2.5 text-right">Views</th>
                        <th className="px-3 py-2.5 text-right">Downloads</th>
                        <th className="px-3 py-2.5 text-right">Shares</th>
                        <th className="px-3 py-2.5 text-right">Comments</th>
                        <th className="py-2.5 pl-3 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {[...overview.recentDailyActivity].reverse().map((row) => (
                        <tr key={row.date}>
                          <td className="py-2.5 pr-4 font-medium text-slate-900">{row.date}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{row.uploads}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{row.views}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{row.downloads}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{row.shares}</td>
                          <td className="px-3 py-2.5 text-right text-slate-700">{row.comments}</td>
                          <td className="py-2.5 pl-3 text-right font-semibold text-slate-900">{row.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-slate-500">
                  No daily activity recorded yet.
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <ConfirmDialog
        open={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        onConfirm={confirmPendingAction}
        title={
          pendingAction?.type === 'role'
            ? `Change role to ${pendingAction.nextRole}?`
            : pendingAction?.type === 'status'
              ? `Set account status to ${pendingAction.nextStatus}?`
              : 'Sign out user sessions?'
        }
        description={
          pendingAction?.type === 'role'
            ? `This will update ${pendingAction.user.email} to ${pendingAction.nextRole}. They will see the change on their next sign-in or token refresh.`
            : pendingAction?.type === 'status'
              ? pendingAction.nextStatus === 'ACTIVE'
                ? `This will reactivate ${pendingAction.user.email} so they can sign in again.`
                : `This will suspend ${pendingAction.user.email} and immediately revoke all their active sessions.`
              : `This will revoke all active login sessions for ${pendingAction?.user.email ?? 'this user'}.`
        }
        confirmLabel={
          pendingAction?.type === 'role'
            ? 'Update role'
            : pendingAction?.type === 'status'
              ? pendingAction.nextStatus === 'ACTIVE'
                ? 'Activate'
                : 'Suspend'
              : 'Revoke sessions'
        }
        destructive={
          pendingAction?.type === 'revoke' ||
          (pendingAction?.type === 'status' && pendingAction.nextStatus !== 'ACTIVE')
        }
        loading={
          statusMutation.isPending || roleMutation.isPending || revokeMutation.isPending
        }
      />
    </div>
  );
}

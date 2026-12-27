import { Suspense, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  FolderOpen,
  Images,
  LogOut,
  Menu,
  Settings,
  Share2,
  ShieldCheck,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { ROUTES } from '@/shared/lib/routes';
import { cn } from '@/shared/lib/cn';
import { ThemeToggle } from '@/shared/theme';
import { Avatar, Badge, DropdownMenu, FullPageSpinner } from '@/shared/ui';
import { useUnreadNotifications } from '@/features/notifications/hooks/useUnreadNotifications';

const userNavigationItems = [
  { label: 'Gallery', to: ROUTES.gallery, icon: Images },
  { label: 'Albums', to: ROUTES.albums, icon: FolderOpen },
  { label: 'Shared', to: ROUTES.shared, icon: Share2 },
  { label: 'Notifications', to: ROUTES.notifications, icon: Bell },
  { label: 'Reports', to: ROUTES.reports, icon: BarChart3 },
] as const;

const adminNavigationItems = [
  { label: 'Overview', to: ROUTES.admin, tab: 'overview', icon: ShieldCheck },
  { label: 'Users', to: `${ROUTES.admin}?tab=users`, tab: 'users', icon: Users },
  { label: 'Analytics', to: `${ROUTES.admin}?tab=analytics`, tab: 'analytics', icon: Activity },
] as const;

export function AppLayout(): React.JSX.Element {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isAdmin = user?.role === 'ADMIN';
  const unreadQuery = useUnreadNotifications();
  const unreadCount = isAdmin ? 0 : (unreadQuery.data?.meta.total ?? 0);

  async function handleLogout(): Promise<void> {
    await logout();
    navigate(ROUTES.login, { replace: true });
  }

  const displayName = user?.email ?? 'Account';
  const homeRoute = isAdmin ? ROUTES.admin : ROUTES.gallery;
  const activeAdminTab = new URLSearchParams(location.search).get('tab') ?? 'overview';

  const navLinks = isAdmin ? (
    <nav aria-label="Admin navigation" className="flex flex-col gap-1.5">
      {adminNavigationItems.map((item) => {
        const Icon = item.icon;
        const isActive = location.pathname === ROUTES.admin && activeAdminTab === item.tab;
        return (
          <Link
            key={item.tab}
            to={item.to}
            onClick={() => setMobileOpen(false)}
            className={cn(
              'inline-flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium transition-colors',
              isActive
                ? 'bg-brand-50 text-brand-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  ) : (
    <nav aria-label="Primary" className="flex flex-col gap-1.5">
      {userNavigationItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              cn(
                'inline-flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
              )
            }
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
            {item.to === ROUTES.notifications && unreadCount > 0 ? (
              <span className="ml-auto rounded-full bg-brand-700 px-2 py-0.5 text-xs font-semibold text-white" aria-label={`${unreadCount} unread notifications`}>
                {unreadCount}
              </span>
            ) : null}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-gallery-border bg-white px-4 py-7 lg:flex">
        <Link to={homeRoute} className="mb-10 inline-flex items-center gap-3 px-2 text-lg font-bold tracking-tight text-slate-900">
          <img src="/favicon.svg" alt="" className="h-11 w-11 shrink-0" />
          <span>Photo Gallery</span>
        </Link>
        <p className="mb-3 px-4 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
          {isAdmin ? 'Administration' : 'Workspace'}
        </p>
        {navLinks}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-gallery-border bg-white/95 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[100rem] items-center justify-between gap-4 px-4 sm:px-7 xl:px-10">
            <Link to={homeRoute} className="inline-flex items-center gap-2 font-bold text-slate-900 lg:hidden">
              <img src="/favicon.svg" alt="" className="h-9 w-9 shrink-0" />
              Photo Gallery
            </Link>
            <span className="hidden text-sm font-medium text-slate-500 lg:block">
              {isAdmin ? 'Admin console' : 'Your workspace'}
            </span>
            <div className="flex items-center gap-2">
            <ThemeToggle />
            <DropdownMenu
              triggerLabel="Open account menu"
              trigger={
                <>
                  <Avatar name={displayName} size="sm" />
                  <span className="hidden max-w-40 truncate text-sm font-medium text-slate-700 md:inline">
                    {displayName}
                  </span>
                  {isAdmin ? (
                    <Badge variant="brand" className="hidden md:inline-flex">
                      Admin
                    </Badge>
                  ) : null}
                </>
              }
              items={[
                {
                  label: 'Profile',
                  icon: <User className="h-4 w-4" aria-hidden="true" />,
                  onClick: () => navigate(ROUTES.settingsProfile),
                },
                {
                  label: 'Account settings',
                  icon: <Settings className="h-4 w-4" aria-hidden="true" />,
                  onClick: () => navigate(ROUTES.settingsAccount),
                },
                {
                  label: 'Sign out',
                  icon: <LogOut className="h-4 w-4" aria-hidden="true" />,
                  danger: true,
                  onClick: () => void handleLogout(),
                },
              ]}
            />
              <button
                type="button"
                className="inline-flex h-10 w-10 items-center justify-center rounded-2xl text-slate-600 hover:bg-brand-50 lg:hidden"
                aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen((value) => !value)}
              >
                {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
              </button>
            </div>
          </div>
          {mobileOpen ? (
            <div className="border-t border-gallery-border bg-white px-4 py-3 lg:hidden">{navLinks}</div>
          ) : null}
        </header>
        <main className="mx-auto w-full max-w-[100rem] flex-1 px-4 py-7 sm:px-7 sm:py-10 xl:px-10">
          <Suspense fallback={<FullPageSpinner label="Loading page…" />}>
            <Outlet />
          </Suspense>
        </main>
        <footer className="border-t border-gallery-border bg-white/60 py-4 text-center text-xs text-slate-500">
          Photo Gallery System
        </footer>
      </div>
    </div>
  );
}

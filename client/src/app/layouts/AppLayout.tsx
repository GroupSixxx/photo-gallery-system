import { Suspense, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Camera,
  FolderOpen,
  Images,
  LogOut,
  Menu,
  Settings,
  Share2,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { ROUTES } from '@/shared/lib/routes';
import { cn } from '@/shared/lib/cn';
import { Avatar, DropdownMenu, FullPageSpinner } from '@/shared/ui';

const navigationItems = [
  { label: 'Gallery', to: ROUTES.gallery, icon: Images },
  { label: 'Albums', to: ROUTES.albums, icon: FolderOpen },
  { label: 'Shared', to: ROUTES.shared, icon: Share2 },
  { label: 'Notifications', to: ROUTES.notifications, icon: Bell },
  { label: 'Reports', to: ROUTES.reports, icon: BarChart3 },
] as const;

export function AppLayout(): React.JSX.Element {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleLogout(): Promise<void> {
    await logout();
    navigate(ROUTES.login, { replace: true });
  }

  const displayName = user?.email ?? 'Account';

  const navLinks = (
    <nav aria-label="Primary" className="flex flex-col gap-1 sm:flex-row sm:items-center">
      {navigationItems.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              cn(
                'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-brand-50 text-brand-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
              )
            }
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {item.label}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              to={ROUTES.gallery}
              className="inline-flex items-center gap-2 text-base font-bold text-slate-900"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-500 text-white">
                <Camera className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="hidden sm:inline">Photo Gallery</span>
            </Link>
            <div className="hidden sm:block">{navLinks}</div>
          </div>

          <div className="flex items-center gap-2">
            <DropdownMenu
              triggerLabel="Open account menu"
              trigger={
                <>
                  <Avatar name={displayName} size="sm" />
                  <span className="hidden max-w-40 truncate text-sm font-medium text-slate-700 md:inline">
                    {displayName}
                  </span>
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
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 sm:hidden"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((value) => !value)}
            >
              {mobileOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
        {mobileOpen ? (
          <div className="border-t border-slate-100 bg-white px-4 py-3 sm:hidden">{navLinks}</div>
        ) : null}
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <Suspense fallback={<FullPageSpinner label="Loading page…" />}>
          <Outlet />
        </Suspense>
      </main>

      <footer className="border-t border-slate-200 bg-white/70 py-4 text-center text-xs text-slate-500">
        Photo Gallery System
      </footer>
    </div>
  );
}

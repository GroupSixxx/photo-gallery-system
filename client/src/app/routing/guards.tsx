import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/shared/auth';
import { LOGIN_ROUTE, ROUTES } from '@/shared/lib/routes';
import { FullPageSpinner } from '@/shared/ui';

/** Gate protected routes; unauthenticated users are sent to login with returnTo. */
export function ProtectedRoute({ children }: { children: ReactNode }): React.JSX.Element {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullPageSpinner label="Checking your session…" />;
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    const target =
      returnTo && returnTo !== '/' ? `${LOGIN_ROUTE}?returnTo=${encodeURIComponent(returnTo)}` : LOGIN_ROUTE;
    return <Navigate to={target} replace />;
  }

  return <>{children}</>;
}

/** Allow only ADMIN accounts into the system administration console. */
export function AdminRoute({ children }: { children: ReactNode }): React.JSX.Element {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <FullPageSpinner label="Checking your session…" />;
  }

  if (user?.role !== 'ADMIN') {
    return <Navigate to={ROUTES.gallery} replace />;
  }

  return <>{children}</>;
}

/** Keep ADMIN accounts focused on system administration rather than personal galleries. */
export function UserOnlyRoute({ children }: { children: ReactNode }): React.JSX.Element {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <FullPageSpinner label="Checking your session…" />;
  }

  if (user?.role === 'ADMIN') {
    return <Navigate to={ROUTES.admin} replace />;
  }

  return <>{children}</>;
}

/** Send `/` to `/admin` for admins and `/gallery` for regular users. */
export function RoleIndexRedirect(): React.JSX.Element {
  const { user } = useAuth();
  return <Navigate to={user?.role === 'ADMIN' ? ROUTES.admin : ROUTES.gallery} replace />;
}

/** Keep authenticated users away from login/register-type pages. */
export function PublicOnlyRoute({ children }: { children: ReactNode }): React.JSX.Element {
  const { user, isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullPageSpinner label="Checking your session…" />;
  }

  if (isAuthenticated) {
    const params = new URLSearchParams(location.search);
    const returnTo = params.get('returnTo');
    const defaultTarget = user?.role === 'ADMIN' ? ROUTES.admin : ROUTES.gallery;
    const safeReturnTo =
      returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : defaultTarget;
    return <Navigate to={safeReturnTo} replace />;
  }

  return <>{children}</>;
}

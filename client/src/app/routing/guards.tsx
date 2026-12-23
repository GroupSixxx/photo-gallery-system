import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/shared/auth';
import { LOGIN_ROUTE } from '@/shared/lib/routes';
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

/** Keep authenticated users away from login/register-type pages. */
export function PublicOnlyRoute({ children }: { children: ReactNode }): React.JSX.Element {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <FullPageSpinner label="Checking your session…" />;
  }

  if (isAuthenticated) {
    const params = new URLSearchParams(location.search);
    const returnTo = params.get('returnTo');
    const safeReturnTo = returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/gallery';
    return <Navigate to={safeReturnTo} replace />;
  }

  return <>{children}</>;
}

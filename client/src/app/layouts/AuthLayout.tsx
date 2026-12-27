import { Suspense } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { ThemeToggle } from '@/shared/theme';
import { FullPageSpinner } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';

/** Centered layout for login/register/verification/password pages. */
export function AuthLayout(): React.JSX.Element {
  return (
    <div className="auth-wash relative flex min-h-screen flex-col px-4 py-10 sm:py-16">
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <Link
          to={ROUTES.login}
          className="mb-8 inline-flex items-center justify-center gap-3 text-xl font-bold tracking-tight text-slate-900"
        >
          <img src="/favicon.svg" alt="" className="h-12 w-12 shrink-0" />
          Photo Gallery
        </Link>
        <Suspense fallback={<FullPageSpinner label="Loading…" />}>
          <Outlet />
        </Suspense>
        <p className="mt-6 text-center text-xs text-slate-500">
          Secure photo albums, sharing, and collaboration.
        </p>
      </div>
    </div>
  );
}

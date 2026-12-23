import { Suspense } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Camera } from 'lucide-react';
import { FullPageSpinner } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';

/** Centered layout for login/register/verification/password pages. */
export function AuthLayout(): React.JSX.Element {
  return (
    <div className="flex min-h-screen flex-col px-4 py-10 sm:py-16">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <Link
          to={ROUTES.login}
          className="mb-6 inline-flex items-center justify-center gap-2 text-lg font-bold text-slate-900"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-violet-500 text-white shadow-sm">
            <Camera className="h-5 w-5" aria-hidden="true" />
          </span>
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

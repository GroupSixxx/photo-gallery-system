import { Suspense } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '@/shared/auth';
import { ROUTES } from '@/shared/lib/routes';
import { ThemeToggle } from '@/shared/theme';
import { FullPageSpinner } from '@/shared/ui';

/** Layout for unauthenticated public pages such as shared link previews. */
export function PublicLayout(): React.JSX.Element {
  const { isAuthenticated } = useAuth();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link
            to={ROUTES.gallery}
            className="inline-flex items-center gap-2 text-base font-bold text-slate-900"
          >
            <img src="/favicon.svg" alt="" className="h-10 w-10 shrink-0" />
            Photo Gallery
          </Link>
          <nav aria-label="Account" className="flex items-center gap-2 text-sm">
            <ThemeToggle />
            {isAuthenticated ? (
              <Link
                to={ROUTES.gallery}
                className="rounded-lg px-3 py-2 font-medium text-brand-700 hover:bg-brand-50"
              >
                Open gallery
              </Link>
            ) : (
              <>
                <Link
                  to={ROUTES.login}
                  className="rounded-lg px-3 py-2 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  Sign in
                </Link>
                <Link
                  to={ROUTES.register}
                  className="rounded-lg bg-brand-600 px-3 py-2 font-medium text-white hover:bg-brand-700"
                >
                  Create account
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <Suspense fallback={<FullPageSpinner label="Loading…" />}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="border-t border-slate-200 bg-white/70 py-4 text-center text-xs text-slate-500">
        Photo Gallery System
      </footer>
    </div>
  );
}

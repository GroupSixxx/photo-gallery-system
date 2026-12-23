import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';
import { Button } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';

export function RouteErrorPage(): React.JSX.Element {
  const error = useRouteError();

  let title = 'Unexpected application error';
  let message = 'Something went wrong while rendering this page.';

  if (isRouteErrorResponse(error)) {
    title = error.status === 404 ? 'Page not found' : `Error ${error.status}`;
    message =
      typeof error.data === 'string' && error.data.length > 0
        ? error.data
        : error.statusText || message;
  } else if (error instanceof Error && error.message.length > 0) {
    message = error.message;
  }

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <p className="text-sm font-semibold uppercase tracking-wide text-rose-600">Error</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">{title}</h1>
      <p className="mt-2 max-w-md text-sm text-slate-500">{message}</p>
      <div className="mt-6 flex gap-2">
        <Button onClick={() => window.location.reload()}>Reload page</Button>
        <Link to={ROUTES.gallery}>
          <Button variant="outline">Go to gallery</Button>
        </Link>
      </div>
    </div>
  );
}

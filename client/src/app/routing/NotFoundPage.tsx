import { Link } from 'react-router-dom';
import { Compass } from 'lucide-react';
import { Button, EmptyState } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';

export function NotFoundPage(): React.JSX.Element {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <EmptyState
        icon={<Compass className="h-6 w-6" aria-hidden="true" />}
        title="Page not found"
        description="The page you are looking for does not exist or has moved."
        className="w-full max-w-lg"
        action={
          <Link to={ROUTES.gallery}>
            <Button>Go to gallery</Button>
          </Link>
        }
      />
    </div>
  );
}

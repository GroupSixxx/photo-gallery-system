import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';
import type { FeatureRoutes } from '@/app/routing/types';

/** Placeholder owned by Meaza — replace with Sharing UI routes. */
function SharedPlaceholder(): React.JSX.Element {
  return (
    <EmptyState
      title="Shared with me"
      description="Sharing management is assigned to Meaza (Workstream G)."
      action={
        <Link to={ROUTES.gallery}>
          <Button variant="outline">Back to gallery</Button>
        </Link>
      }
    />
  );
}

export const routes: FeatureRoutes = {
  public: [],
  protected: [{ path: ROUTES.shared, element: <SharedPlaceholder /> }],
};

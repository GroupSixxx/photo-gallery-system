import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';
import type { FeatureRoutes } from '@/app/routing/types';

/** Placeholder owned by Meaza — replace with the Media Gallery UI routes. */
function MediaPlaceholder(): React.JSX.Element {
  return (
    <EmptyState
      title="Gallery"
      description="Media upload and gallery browsing are assigned to Meaza (Workstream E)."
      action={
        <Link to={ROUTES.albums}>
          <Button variant="outline">Go to albums</Button>
        </Link>
      }
    />
  );
}

export const routes: FeatureRoutes = {
  public: [],
  protected: [{ path: ROUTES.gallery, element: <MediaPlaceholder /> }],
};

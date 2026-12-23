import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';
import type { FeatureRoutes } from '@/app/routing/types';

/** Placeholder owned by Meaza — replace with the Album UI routes. */
function AlbumsPlaceholder(): React.JSX.Element {
  return (
    <EmptyState
      title="Albums"
      description="Album management is assigned to Meaza (Workstream D)."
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
  protected: [{ path: ROUTES.albums, element: <AlbumsPlaceholder /> }],
};

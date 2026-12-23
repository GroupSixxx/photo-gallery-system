import { Link } from 'react-router-dom';
import { Button, EmptyState } from '@/shared/ui';
import { ROUTES } from '@/shared/lib/routes';
import type { FeatureRoutes } from '@/app/routing/types';

/** Placeholder owned by Meaza — replace with Reporting UI routes. */
function ReportsPlaceholder(): React.JSX.Element {
  return (
    <EmptyState
      title="Reports"
      description="Usage and activity reporting is assigned to Meaza (Workstream I)."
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
  protected: [{ path: ROUTES.reports, element: <ReportsPlaceholder /> }],
};

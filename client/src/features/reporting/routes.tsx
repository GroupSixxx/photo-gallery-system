import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [{ path: ROUTES.reports, element: <ReportsPage /> }],
};

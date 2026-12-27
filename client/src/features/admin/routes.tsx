import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [{ path: ROUTES.admin, element: <AdminDashboardPage /> }],
};

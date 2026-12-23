import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [{ path: ROUTES.notifications, element: <NotificationsPage /> }],
};

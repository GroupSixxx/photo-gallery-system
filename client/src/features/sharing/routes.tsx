import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const SharedPage = lazy(() =>
  import('./pages/SharedPage').then((m) => ({ default: m.SharedPage })),
);

const PublicSharePage = lazy(() =>
  import('./pages/PublicSharePage').then((m) => ({ default: m.PublicSharePage })),
);

export const routes: FeatureRoutes = {
  public: [{ path: '/share/:token', element: <PublicSharePage /> }],
  protected: [{ path: ROUTES.shared, element: <SharedPage /> }],
};

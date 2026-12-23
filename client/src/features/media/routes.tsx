import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const GalleryPage = lazy(() =>
  import('./pages/GalleryPage').then((m) => ({ default: m.GalleryPage })),
);

const MediaDetailPage = lazy(() =>
  import('./pages/MediaDetailPage').then((m) => ({ default: m.MediaDetailPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [
    { path: ROUTES.gallery, element: <GalleryPage /> },
    { path: '/media/:mediaId', element: <MediaDetailPage /> },
  ],
};

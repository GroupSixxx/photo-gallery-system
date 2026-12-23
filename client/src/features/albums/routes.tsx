import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const AlbumsListPage = lazy(() =>
  import('./pages/AlbumsListPage').then((m) => ({ default: m.AlbumsListPage })),
);

const AlbumDetailPage = lazy(() =>
  import('./pages/AlbumDetailPage').then((m) => ({ default: m.AlbumDetailPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [
    { path: ROUTES.albums, element: <AlbumsListPage /> },
    { path: '/albums/:albumId', element: <AlbumDetailPage /> },
  ],
};

import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { ROUTES } from '@/shared/lib/routes';
import { routes as authRoutes } from '@/features/auth/routes';
import { routes as profileRoutes } from '@/features/profile/routes';
import { routes as notificationsRoutes } from '@/features/notifications/routes';
import { routes as albumsRoutes } from '@/features/albums/routes';
import { routes as mediaRoutes } from '@/features/media/routes';
import { routes as commentsRoutes } from '@/features/comments/routes';
import { routes as sharingRoutes } from '@/features/sharing/routes';
import { routes as reportingRoutes } from '@/features/reporting/routes';
import type { FeatureRoutes } from './routing/types';
import { ProtectedRoute, PublicOnlyRoute } from './routing/guards';
import { RouteErrorPage } from './routing/RouteErrorPage';
import { NotFoundPage } from './routing/NotFoundPage';
import { AppLayout } from './layouts/AppLayout';
import { AuthLayout } from './layouts/AuthLayout';
import { PublicLayout } from './layouts/PublicLayout';

const featureRoutes: FeatureRoutes[] = [
  authRoutes,
  profileRoutes,
  notificationsRoutes,
  albumsRoutes,
  mediaRoutes,
  commentsRoutes,
  sharingRoutes,
  reportingRoutes,
];

/**
 * Compose feature-owned route lists under the shared layouts.
 * Feature owners edit only their own `features/<feature>/routes.tsx`;
 * this file is owned by Mahi and does not change after the foundation.
 */
export function buildAppRoutes(): RouteObject[] {
  const nonAuthPublic = featureRoutes
    .filter((feature) => feature !== authRoutes)
    .flatMap((feature) => feature.public);

  const protectedChildren = featureRoutes.flatMap((feature) => feature.protected);

  return [
    {
      element: (
        <PublicOnlyRoute>
          <AuthLayout />
        </PublicOnlyRoute>
      ),
      errorElement: <RouteErrorPage />,
      children: authRoutes.public,
    },
    {
      element: <PublicLayout />,
      errorElement: <RouteErrorPage />,
      children: nonAuthPublic,
    },
    {
      path: '/',
      element: (
        <ProtectedRoute>
          <AppLayout />
        </ProtectedRoute>
      ),
      errorElement: <RouteErrorPage />,
      children: [
        { index: true, element: <Navigate to={ROUTES.gallery} replace /> },
        ...protectedChildren,
      ],
    },
    {
      path: '*',
      element: <PublicLayout />,
      errorElement: <RouteErrorPage />,
      children: [{ path: '*', element: <NotFoundPage /> }],
    },
  ];
}

export const router = createBrowserRouter(buildAppRoutes());

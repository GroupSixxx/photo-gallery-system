import { createBrowserRouter, type RouteObject } from 'react-router-dom';
import { routes as authRoutes } from '@/features/auth/routes';
import { routes as profileRoutes } from '@/features/profile/routes';
import { routes as notificationsRoutes } from '@/features/notifications/routes';
import { routes as albumsRoutes } from '@/features/albums/routes';
import { routes as mediaRoutes } from '@/features/media/routes';
import { routes as commentsRoutes } from '@/features/comments/routes';
import { routes as sharingRoutes } from '@/features/sharing/routes';
import { routes as reportingRoutes } from '@/features/reporting/routes';
import { routes as adminRoutes } from '@/features/admin/routes';
import type { FeatureRoutes } from './routing/types';
import {
  AdminRoute,
  ProtectedRoute,
  PublicOnlyRoute,
  RoleIndexRedirect,
  UserOnlyRoute,
} from './routing/guards';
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
  adminRoutes,
];

const userOnlyFeatureRoutes: FeatureRoutes[] = [
  notificationsRoutes,
  albumsRoutes,
  mediaRoutes,
  commentsRoutes,
  sharingRoutes,
  reportingRoutes,
];

/**
 * Compose feature-owned route lists under the shared layouts.
 */
export function buildAppRoutes(): RouteObject[] {
  const nonAuthPublic = featureRoutes
    .filter((feature) => feature !== authRoutes)
    .flatMap((feature) => feature.public);

  const sharedProtected = profileRoutes.protected;
  const userOnlyProtected = userOnlyFeatureRoutes
    .flatMap((feature) => feature.protected)
    .map((route) => ({
      ...route,
      element: <UserOnlyRoute>{route.element}</UserOnlyRoute>,
    }));
  const adminOnlyProtected = adminRoutes.protected.map((route) => ({
    ...route,
    element: <AdminRoute>{route.element}</AdminRoute>,
  }));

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
        { index: true, element: <RoleIndexRedirect /> },
        ...sharedProtected,
        ...userOnlyProtected,
        ...adminOnlyProtected,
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

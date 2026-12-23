import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
);
const AccountSettingsPage = lazy(() =>
  import('./pages/AccountSettingsPage').then((m) => ({ default: m.AccountSettingsPage })),
);

export const routes: FeatureRoutes = {
  public: [],
  protected: [
    { path: ROUTES.settingsProfile, element: <ProfilePage /> },
    { path: ROUTES.settingsAccount, element: <AccountSettingsPage /> },
  ],
};

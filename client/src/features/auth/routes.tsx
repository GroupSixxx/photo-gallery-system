import { lazy } from 'react';
import type { FeatureRoutes } from '@/app/routing/types';
import { ROUTES } from '@/shared/lib/routes';

const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() =>
  import('./pages/RegisterPage').then((m) => ({ default: m.RegisterPage })),
);
const VerifyEmailPage = lazy(() =>
  import('./pages/VerifyEmailPage').then((m) => ({ default: m.VerifyEmailPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })),
);

export const routes: FeatureRoutes = {
  public: [
    { path: ROUTES.login, element: <LoginPage /> },
    { path: ROUTES.register, element: <RegisterPage /> },
    { path: ROUTES.verifyEmail, element: <VerifyEmailPage /> },
    { path: ROUTES.forgotPassword, element: <ForgotPasswordPage /> },
    { path: ROUTES.resetPassword, element: <ResetPasswordPage /> },
  ],
  protected: [],
};

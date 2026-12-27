import { Router } from 'express';
import { config } from '../config';
import { adminController } from '../controllers/admin.controller';
import { authController } from '../controllers/auth.controller';
import { authenticate, requireRole } from '../middleware/authenticate';
import { createRateLimiter } from '../middleware/rate-limit';
import { validateBody } from '../middleware/validate';
import {
  forgotPasswordBodySchema,
  loginBodySchema,
  refreshBodySchema,
  registerBodySchema,
  resendVerificationBodySchema,
  resetPasswordBodySchema,
  verifyEmailBodySchema,
} from '../validators/auth.validators';

export const authRouter = Router();

// Separate Redis counters per sensitive endpoint so exhausting one bucket
// (e.g. login attempts) does not block unrelated flows (e.g. password reset).
const registerLimiter = createRateLimiter({
  name: 'register',
  max: config.RATE_LIMIT_REGISTER_MAX,
});
const loginLimiter = createRateLimiter({
  name: 'login',
  max: config.RATE_LIMIT_LOGIN_MAX,
});
const refreshLimiter = createRateLimiter({
  name: 'refresh',
  max: config.RATE_LIMIT_REFRESH_MAX,
});
const forgotPasswordLimiter = createRateLimiter({
  name: 'forgot-password',
  max: config.RATE_LIMIT_PASSWORD_RESET_MAX,
});
const resetPasswordLimiter = createRateLimiter({
  name: 'reset-password',
  max: config.RATE_LIMIT_PASSWORD_RESET_MAX,
});
const verifyEmailLimiter = createRateLimiter({
  name: 'verify-email',
  max: config.RATE_LIMIT_VERIFICATION_MAX,
});
const resendVerificationLimiter = createRateLimiter({
  name: 'resend-verification',
  max: config.RATE_LIMIT_VERIFICATION_MAX,
});

authRouter.post(
  '/register',
  registerLimiter,
  validateBody(registerBodySchema),
  authController.register,
);

authRouter.post('/login', loginLimiter, validateBody(loginBodySchema), authController.login);

authRouter.post('/refresh', refreshLimiter, validateBody(refreshBodySchema), authController.refresh);

authRouter.post('/logout', authenticate, authController.logout);

authRouter.post('/logout-all', authenticate, authController.logoutAll);

authRouter.post(
  '/verify-email',
  verifyEmailLimiter,
  validateBody(verifyEmailBodySchema),
  authController.verifyEmail,
);

authRouter.post(
  '/resend-verification',
  resendVerificationLimiter,
  validateBody(resendVerificationBodySchema),
  authController.resendVerification,
);

authRouter.post(
  '/forgot-password',
  forgotPasswordLimiter,
  validateBody(forgotPasswordBodySchema),
  authController.forgotPassword,
);

authRouter.post(
  '/reset-password',
  resetPasswordLimiter,
  validateBody(resetPasswordBodySchema),
  authController.resetPassword,
);

authRouter.get('/me', authenticate, authController.me);

// Admin-only user & active session management endpoints.
authRouter.get('/admin/users', authenticate, requireRole('ADMIN'), adminController.listUsers);
authRouter.patch(
  '/admin/users/:userId/status',
  authenticate,
  requireRole('ADMIN'),
  adminController.updateStatus,
);
authRouter.patch(
  '/admin/users/:userId/role',
  authenticate,
  requireRole('ADMIN'),
  adminController.updateRole,
);
authRouter.post(
  '/admin/users/:userId/revoke-sessions',
  authenticate,
  requireRole('ADMIN'),
  adminController.revokeSessions,
);

import { Router } from 'express';
import { config } from '../config';
import { preferenceController } from '../controllers/preference.controller';
import { profileController } from '../controllers/profile.controller';
import { authenticate } from '../middleware/authenticate';
import { createRateLimiter } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';
import { userIdParamsSchema } from '../validators/common.validators';
import { updatePreferencesBodySchema } from '../validators/preferences.validators';
import { updateProfileBodySchema } from '../validators/profile.validators';

export const userRouter = Router();

const profileReadLimiter = createRateLimiter({
  name: 'profile-read',
  max: config.RATE_LIMIT_READ_MAX,
});
const profileWriteLimiter = createRateLimiter({
  name: 'profile-write',
  max: config.RATE_LIMIT_WRITE_MAX,
});
const preferencesReadLimiter = createRateLimiter({
  name: 'preferences-read',
  max: config.RATE_LIMIT_READ_MAX,
});
const preferencesWriteLimiter = createRateLimiter({
  name: 'preferences-write',
  max: config.RATE_LIMIT_WRITE_MAX,
});

// Static `/me` paths are registered before `/:userId` so they are never
// interpreted as a UUID lookup.
userRouter.get('/me', profileReadLimiter, authenticate, profileController.getOwnProfile);

userRouter.patch(
  '/me',
  profileWriteLimiter,
  authenticate,
  validateBody(updateProfileBodySchema),
  profileController.updateOwnProfile,
);

userRouter.get(
  '/me/preferences',
  preferencesReadLimiter,
  authenticate,
  preferenceController.getOwnPreferences,
);

userRouter.patch(
  '/me/preferences',
  preferencesWriteLimiter,
  authenticate,
  validateBody(updatePreferencesBodySchema),
  preferenceController.updateOwnPreferences,
);

userRouter.get(
  '/:userId',
  profileReadLimiter,
  authenticate,
  validateParams(userIdParamsSchema),
  profileController.getPublicProfile,
);

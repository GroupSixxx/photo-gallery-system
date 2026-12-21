import type { Request, Response } from 'express';
import { profileService } from '../services/profile.service';
import type { AccessTokenClaims } from '../utils/jwt';
import { Errors } from '../utils/errors';
import type { UserIdParams } from '../validators/common.validators';
import type { UpdateProfileBody } from '../validators/profile.validators';

/** Thin HTTP layer for profile endpoints. All business rules live in services. */
function requireAuth(req: Request): AccessTokenClaims {
  if (!req.auth) {
    throw Errors.unauthenticated();
  }
  return req.auth;
}

export const profileController = {
  async getPublicProfile(req: Request, res: Response): Promise<void> {
    const { userId } = req.params as UserIdParams;
    const profile = await profileService.getPublicProfile(userId);
    res.status(200).json({ data: profile });
  },

  async getOwnProfile(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    const profile = await profileService.getOwnProfile(auth.sub);
    res.status(200).json({ data: profile });
  },

  async updateOwnProfile(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    const body = req.body as UpdateProfileBody;
    const profile = await profileService.updateOwnProfile(auth.sub, body);
    res.status(200).json({ data: profile });
  },
};

import type { Request, Response } from 'express';
import { preferenceService } from '../services/preference.service';
import { Errors } from '../utils/errors';
import type { AccessTokenClaims } from '../utils/jwt';
import type { UpdatePreferencesBody } from '../validators/preferences.validators';

/** Thin HTTP layer for preference endpoints. All business rules live in services. */
function requireAuth(req: Request): AccessTokenClaims {
  if (!req.auth) {
    throw Errors.unauthenticated();
  }
  return req.auth;
}

export const preferenceController = {
  async getOwnPreferences(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    const preferences = await preferenceService.getOwnPreferences(auth.sub);
    res.status(200).json({ data: preferences });
  },

  async updateOwnPreferences(req: Request, res: Response): Promise<void> {
    const auth = requireAuth(req);
    const body = req.body as UpdatePreferencesBody;
    const preferences = await preferenceService.updateOwnPreferences(auth.sub, body);
    res.status(200).json({ data: preferences });
  },
};

import type { NextFunction, Request, Response } from "express";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";
import { ApiError } from "../utils/ApiError.js";

export function createAdminController(
  profileService: Pick<ProfileService, "getAdminOverview"> = defaultProfileService
) {
  return {
    async getAdminStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user || !req.accessToken) {
          throw ApiError.unauthorized("Authentication required");
        }

        const overview = await profileService.getAdminOverview(req.accessToken);
        res.status(200).json({
          success: true,
          data: {
            message: "Administrative access verified",
            user: req.user,
            overview,
          },
        });
      } catch (error) {
        next(error);
      }
    },
  };
}

export const adminController = createAdminController();

import { Router, type RequestHandler } from "express";
import { createProfileController } from "../controllers/profile.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";

export function createProfileRouter(
  authMiddleware: RequestHandler = authenticate,
  profileService: ProfileService = defaultProfileService
): Router {
  const router = Router();
  const controller = createProfileController(profileService);

  router.get("/me", authMiddleware, controller.getMyProfile);
  router.patch("/me", authMiddleware, controller.updateMyProfile);
  router.get("/:id", authMiddleware, controller.getProfileById);

  return router;
}

export const profileRouter = createProfileRouter();

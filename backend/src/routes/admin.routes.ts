import { Router, type RequestHandler } from "express";
import { createAdminController } from "../controllers/admin.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { createRequireRole } from "../middleware/authorize.middleware.js";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";

export function createAdminRouter(
  authMiddleware: RequestHandler = authenticate,
  profileService: ProfileService = defaultProfileService
): Router {
  const router = Router();
  const controller = createAdminController(profileService);
  const requireRole = createRequireRole(profileService);

  router.get("/status", authMiddleware, requireRole("admin"), controller.getAdminStatus);

  return router;
}

export const adminRouter = createAdminRouter();

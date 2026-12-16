import { Router } from "express";
import { createAuthMiddleware } from "../middleware/auth.middleware.js";
import { defaultAuthService, type AuthService } from "../services/auth.service.js";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";
import { createAdminRouter } from "./admin.routes.js";
import { createAuthRouter } from "./auth.routes.js";
import { healthRouter } from "./health.routes.js";
import { createProfileRouter } from "./profile.routes.js";

export interface ApiRouterDependencies {
  authService?: AuthService;
  profileService?: ProfileService;
}

export function createApiV1Router(deps: ApiRouterDependencies = {}): Router {
  const router = Router();
  const authService = deps.authService ?? defaultAuthService;
  const authMiddleware = createAuthMiddleware(authService);
  const profileService = deps.profileService ?? defaultProfileService;

  router.use(healthRouter);
  router.use("/auth", createAuthRouter(authMiddleware, authService));
  router.use("/profiles", createProfileRouter(authMiddleware, profileService));
  router.use("/admin", createAdminRouter(authMiddleware, profileService));

  return router;
}

export const apiV1Router = createApiV1Router();

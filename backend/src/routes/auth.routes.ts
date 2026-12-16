import { Router, type RequestHandler } from "express";
import {
  createAuthController,
  getCurrentUser,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { defaultAuthService, type AuthService } from "../services/auth.service.js";

export function createAuthRouter(
  authMiddleware: RequestHandler = authenticate,
  authService: AuthService = defaultAuthService
): Router {
  const router = Router();
  const controller = createAuthController(authService);

  router.post("/signup", controller.signUp);
  router.post("/signin", controller.signIn);
  router.get("/me", authMiddleware, getCurrentUser);

  return router;
}

export const authRouter = createAuthRouter();

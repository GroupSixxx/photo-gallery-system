import type { NextFunction, Request, RequestHandler, Response } from "express";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";
import type { UserRole } from "../types/auth.types.js";
import { ApiError } from "../utils/ApiError.js";

/**
 * Factory for role-based authorization middleware that always checks the user's
 * trusted role from public.profiles in PostgreSQL.
 */
export function createRequireRole(
  profileService: Pick<ProfileService, "getTrustedUserRole"> = defaultProfileService
) {
  return function requireRole(...allowedRoles: UserRole[]): RequestHandler {
    return async function authorize(
      req: Request,
      _res: Response,
      next: NextFunction
    ): Promise<void> {
      try {
        if (!req.user || !req.accessToken) {
          next(ApiError.unauthorized("Authentication required"));
          return;
        }

        const trustedRole = await profileService.getTrustedUserRole(
          req.user.id,
          req.accessToken
        );
        req.user.role = trustedRole;

        if (!trustedRole || !allowedRoles.includes(trustedRole)) {
          next(ApiError.forbidden("You do not have permission to access this resource"));
          return;
        }

        next();
      } catch (error) {
        next(error);
      }
    };
  };
}

export const requireRole = createRequireRole();

import type { NextFunction, Request, RequestHandler, Response } from "express";
import { defaultAuthService, type AuthService } from "../services/auth.service.js";
import { ApiError } from "../utils/ApiError.js";

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = authorizationHeader.match(/^Bearer\s+(\S+)$/i);
  if (!match) {
    return null;
  }
  const token = match[1]?.trim();
  return token ? token : null;
}

/**
 * Factory for authentication middleware; accepts a custom AuthService for testing.
 */
export function createAuthMiddleware(authService: AuthService = defaultAuthService): RequestHandler {
  return async function authenticate(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        next(ApiError.unauthorized("Missing or invalid authorization token"));
        return;
      }

      const verifiedUser = await authService.verifyAccessToken(token);
      req.user = verifiedUser;
      req.accessToken = token;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const authenticate = createAuthMiddleware();

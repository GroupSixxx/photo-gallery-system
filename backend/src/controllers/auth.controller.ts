import type { NextFunction, Request, Response } from "express";
import { defaultAuthService, type AuthService } from "../services/auth.service.js";
import type { SignInInput, SignUpInput } from "../types/auth.types.js";
import { ApiError } from "../utils/ApiError.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireBodyObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw ApiError.badRequest("Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function parseEmail(raw: unknown): string {
  if (typeof raw !== "string") {
    throw ApiError.badRequest("email must be a valid email address");
  }
  const normalized = raw.trim().toLowerCase();
  if (!EMAIL_REGEX.test(normalized) || normalized.length > 254) {
    throw ApiError.badRequest("email must be a valid email address");
  }
  return normalized;
}

function parsePassword(raw: unknown, enforceMinLength: boolean): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw ApiError.badRequest("password is required");
  }
  if (enforceMinLength && raw.length < 6) {
    throw ApiError.badRequest("password must be at least 6 characters");
  }
  if (raw.length > 128) {
    throw ApiError.badRequest("password must not exceed 128 characters");
  }
  return raw;
}

function parseSignUpBody(body: unknown): SignUpInput {
  const record = requireBodyObject(body);

  if ("role" in record) {
    throw ApiError.forbidden("Users are not permitted to assign roles during registration");
  }

  const email = parseEmail(record.email);
  const password = parsePassword(record.password, true);

  let fullName: string | undefined;
  if ("full_name" in record && record.full_name !== undefined) {
    if (typeof record.full_name !== "string") {
      throw ApiError.badRequest("full_name must be a string");
    }
    const trimmed = record.full_name.trim();
    if (trimmed.length === 0 || trimmed.length > 150) {
      throw ApiError.badRequest("full_name must be between 1 and 150 characters");
    }
    fullName = trimmed;
  }

  return { email, password, ...(fullName ? { full_name: fullName } : {}) };
}

function parseSignInBody(body: unknown): SignInInput {
  const record = requireBodyObject(body);
  return {
    email: parseEmail(record.email),
    password: parsePassword(record.password, false),
  };
}

/**
 * Returns the verified Supabase user identity and trusted database role.
 */
export function getCurrentUser(req: Request, res: Response): void {
  if (!req.user) {
    throw ApiError.unauthorized("Authentication required");
  }

  res.status(200).json({
    success: true,
    data: {
      user: req.user,
    },
  });
}

export function createAuthController(authService: AuthService = defaultAuthService) {
  return {
    async signUp(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        const input = parseSignUpBody(req.body);
        const result = await authService.signUp(input);
        res.status(201).json({
          success: true,
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async signIn(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        const input = parseSignInBody(req.body);
        const result = await authService.signIn(input);
        res.status(200).json({
          success: true,
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },
  };
}

export const authController = createAuthController();

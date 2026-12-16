import type { NextFunction, Request, Response } from "express";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";
import type { UpdateProfileInput } from "../types/auth.types.js";
import { ApiError } from "../utils/ApiError.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_UPDATE_FIELDS = new Set(["full_name", "avatar_url"]);
const PROTECTED_FIELDS = new Set(["id", "created_at", "updated_at"]);

function parseUpdateProfileBody(body: unknown): UpdateProfileInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw ApiError.badRequest("Request body must be a JSON object");
  }

  const record = body as Record<string, unknown>;

  if ("role" in record) {
    throw ApiError.forbidden("Users are not permitted to change their role");
  }

  for (const key of Object.keys(record)) {
    if (PROTECTED_FIELDS.has(key)) {
      throw ApiError.badRequest(`Field '${key}' cannot be modified`);
    }
    if (!ALLOWED_UPDATE_FIELDS.has(key)) {
      throw ApiError.badRequest(`Unsupported profile field '${key}'`);
    }
  }

  const input: UpdateProfileInput = {};

  if ("full_name" in record) {
    if (typeof record.full_name !== "string") {
      throw ApiError.badRequest("full_name must be a string");
    }
    const trimmed = record.full_name.trim();
    if (trimmed.length === 0 || trimmed.length > 150) {
      throw ApiError.badRequest("full_name must be between 1 and 150 characters");
    }
    input.full_name = trimmed;
  }

  if ("avatar_url" in record) {
    if (record.avatar_url === null || record.avatar_url === "") {
      input.avatar_url = null;
    } else if (typeof record.avatar_url === "string") {
      const trimmedUrl = record.avatar_url.trim();
      if (trimmedUrl.length > 2048) {
        throw ApiError.badRequest("avatar_url exceeds maximum length of 2048 characters");
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(trimmedUrl);
      } catch {
        throw ApiError.badRequest("avatar_url must be a valid URL");
      }
      if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
        throw ApiError.badRequest("avatar_url must use http or https protocol");
      }
      input.avatar_url = trimmedUrl;
    } else {
      throw ApiError.badRequest("avatar_url must be a valid URL string or null");
    }
  }

  if (input.full_name === undefined && input.avatar_url === undefined) {
    throw ApiError.badRequest("Provide at least one updatable field: full_name or avatar_url");
  }

  return input;
}

export function createProfileController(
  profileService: ProfileService = defaultProfileService
) {
  return {
    async getMyProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user || !req.accessToken) {
          throw ApiError.unauthorized("Authentication required");
        }

        const profile = await profileService.getMyProfile(req.user.id, req.accessToken);
        res.status(200).json({
          success: true,
          data: { profile },
        });
      } catch (error) {
        next(error);
      }
    },

    async updateMyProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user || !req.accessToken) {
          throw ApiError.unauthorized("Authentication required");
        }

        const updates = parseUpdateProfileBody(req.body);
        const profile = await profileService.updateMyProfile(
          req.user.id,
          req.accessToken,
          updates
        );

        res.status(200).json({
          success: true,
          data: { profile },
        });
      } catch (error) {
        next(error);
      }
    },

    async getProfileById(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!req.user || !req.accessToken) {
          throw ApiError.unauthorized("Authentication required");
        }

        const rawId = req.params.id;
        const profileId = typeof rawId === "string" ? rawId : "";
        if (!UUID_REGEX.test(profileId)) {
          throw ApiError.badRequest("Invalid profile ID format");
        }

        const profile = await profileService.getProfileById(profileId, req.accessToken);
        if (!profile) {
          throw ApiError.notFound("Profile not found or access denied");
        }

        res.status(200).json({
          success: true,
          data: { profile },
        });
      } catch (error) {
        next(error);
      }
    },
  };
}

export const profileController = createProfileController();

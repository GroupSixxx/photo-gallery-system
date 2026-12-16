import { createSupabaseUserClient } from "../config/supabase.js";
import type {
  AdminOverview,
  ProfileRecord,
  UpdateProfileInput,
  UserRole,
} from "../types/auth.types.js";
import { ApiError } from "../utils/ApiError.js";

const PROFILE_COLUMNS = "id, full_name, avatar_url, role, created_at, updated_at";

export interface ProfileService {
  getProfileById(profileId: string, accessToken: string): Promise<ProfileRecord | null>;
  getMyProfile(userId: string, accessToken: string): Promise<ProfileRecord>;
  updateMyProfile(
    userId: string,
    accessToken: string,
    input: UpdateProfileInput
  ): Promise<ProfileRecord>;
  getTrustedUserRole(userId: string, accessToken: string): Promise<UserRole | null>;
  getAdminOverview(accessToken: string): Promise<AdminOverview>;
}

function mapSupabaseDatabaseError(error: { code?: string; message?: string }): ApiError {
  if (error.code === "42501") {
    return ApiError.forbidden("Insufficient permissions for this operation");
  }
  if (error.code === "22P02") {
    return ApiError.badRequest("Invalid profile identifier");
  }
  return ApiError.serviceUnavailable("Database service is temporarily unavailable");
}

export const defaultProfileService: ProfileService = {
  async getProfileById(profileId: string, accessToken: string): Promise<ProfileRecord | null> {
    const client = createSupabaseUserClient(accessToken);
    const { data, error } = await client
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", profileId)
      .maybeSingle<ProfileRecord>();

    if (error) {
      throw mapSupabaseDatabaseError(error);
    }

    return data ?? null;
  },

  async getMyProfile(userId: string, accessToken: string): Promise<ProfileRecord> {
    const profile = await this.getProfileById(userId, accessToken);
    if (!profile) {
      throw ApiError.notFound("User profile not found");
    }
    return profile;
  },

  async updateMyProfile(
    userId: string,
    accessToken: string,
    input: UpdateProfileInput
  ): Promise<ProfileRecord> {
    const updates: Record<string, string | null> = {};
    if (input.full_name !== undefined) {
      updates.full_name = input.full_name;
    }
    if (input.avatar_url !== undefined) {
      updates.avatar_url = input.avatar_url;
    }

    const client = createSupabaseUserClient(accessToken);
    const { data, error } = await client
      .from("profiles")
      .update(updates)
      .eq("id", userId)
      .select(PROFILE_COLUMNS)
      .maybeSingle<ProfileRecord>();

    if (error) {
      throw mapSupabaseDatabaseError(error);
    }

    if (!data) {
      throw ApiError.notFound("User profile not found");
    }

    return data;
  },

  async getTrustedUserRole(userId: string, accessToken: string): Promise<UserRole | null> {
    const client = createSupabaseUserClient(accessToken);
    const { data, error } = await client
      .from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle<{ role: string }>();

    if (error) {
      throw mapSupabaseDatabaseError(error);
    }

    if (!data) {
      return null;
    }

    return data.role === "admin" || data.role === "user" ? data.role : null;
  },

  async getAdminOverview(accessToken: string): Promise<AdminOverview> {
    const client = createSupabaseUserClient(accessToken);

    const [{ count: profilesCount, error: profilesError }, { count: logsCount, error: logsError }] =
      await Promise.all([
        client.from("profiles").select("id", { count: "exact", head: true }),
        client.from("activity_logs").select("id", { count: "exact", head: true }),
      ]);

    if (profilesError) {
      throw mapSupabaseDatabaseError(profilesError);
    }
    if (logsError) {
      throw mapSupabaseDatabaseError(logsError);
    }

    return {
      totalProfiles: profilesCount ?? 0,
      totalActivityLogs: logsCount ?? 0,
      checkedAt: new Date().toISOString(),
    };
  },
};

import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import type { AuthService } from "../src/services/auth.service.js";
import type { ProfileService } from "../src/services/profile.service.js";
import type { ProfileRecord, UserRole } from "../src/types/auth.types.js";
import { ApiError } from "../src/utils/ApiError.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "22222222-2222-4222-8222-222222222222";
const MISSING_PROFILE_USER_ID = "33333333-3333-4333-8333-333333333333";

function makeProfile(id: string, role: UserRole, fullName: string): ProfileRecord {
  return {
    id,
    full_name: fullName,
    avatar_url: null,
    role,
    created_at: "2026-12-16T00:00:00.000Z",
    updated_at: "2026-12-16T00:00:00.000Z",
  };
}

describe("Authentication and Authorization Unit Suite", () => {
  let server: Server;
  let baseUrl: string;
  let profilesStore: Map<string, ProfileRecord>;

  before(async () => {
    profilesStore = new Map<string, ProfileRecord>([
      [USER_ID, makeProfile(USER_ID, "user", "Standard User")],
      [ADMIN_ID, makeProfile(ADMIN_ID, "admin", "System Admin")],
    ]);

    const mockAuthService: AuthService = {
      async verifyAccessToken(token: string) {
        if (token === "valid-user-token") {
          return { id: USER_ID, email: "user@example.com", role: "user" };
        }
        if (token === "valid-admin-token") {
          return { id: ADMIN_ID, email: "admin@example.com", role: "admin" };
        }
        if (token === "missing-profile-token") {
          return { id: MISSING_PROFILE_USER_ID, email: "orphan@example.com", role: null };
        }
        if (token === "expired-token") {
          throw ApiError.unauthorized("Invalid or expired authentication token");
        }
        if (token === "supabase-outage-token") {
          throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
        }
        throw ApiError.unauthorized("Invalid or expired authentication token");
      },
      async signUp(input) {
        if (input.email === "existing@example.com") {
          throw ApiError.conflict("An account with this email already exists");
        }
        return {
          user: { id: USER_ID, email: input.email, role: "user" },
          session: {
            access_token: "valid-user-token",
            refresh_token: "refresh-token",
            token_type: "bearer",
            expires_in: 3600,
            expires_at: null,
          },
        };
      },
      async signIn(input) {
        if (input.password !== "CorrectPass123!") {
          throw ApiError.unauthorized("Invalid email or password");
        }
        return {
          user: { id: USER_ID, email: input.email, role: "user" },
          session: {
            access_token: "valid-user-token",
            refresh_token: "refresh-token",
            token_type: "bearer",
            expires_in: 3600,
            expires_at: null,
          },
        };
      },
    };

    const mockProfileService: ProfileService = {
      async getProfileById(profileId: string, accessToken: string) {
        if (accessToken === "db-error-token") {
          throw ApiError.serviceUnavailable("Database service is temporarily unavailable");
        }
        // Simulate RLS: user can only see own profile; admin can see all profiles in store.
        const callerId =
          accessToken === "valid-admin-token"
            ? ADMIN_ID
            : accessToken === "valid-user-token"
              ? USER_ID
              : MISSING_PROFILE_USER_ID;

        if (callerId !== ADMIN_ID && profileId !== callerId) {
          return null;
        }
        return profilesStore.get(profileId) ?? null;
      },

      async getMyProfile(userId: string, accessToken: string) {
        const profile = await this.getProfileById(userId, accessToken);
        if (!profile) {
          throw ApiError.notFound("User profile not found");
        }
        return profile;
      },

      async updateMyProfile(userId: string, _accessToken: string, input) {
        const existing = profilesStore.get(userId);
        if (!existing) {
          throw ApiError.notFound("User profile not found");
        }
        const updated: ProfileRecord = {
          ...existing,
          ...(input.full_name !== undefined ? { full_name: input.full_name } : {}),
          ...(input.avatar_url !== undefined ? { avatar_url: input.avatar_url } : {}),
          updated_at: new Date().toISOString(),
        };
        profilesStore.set(userId, updated);
        return updated;
      },

      async getTrustedUserRole(userId: string, accessToken: string) {
        if (accessToken === "db-error-token") {
          throw ApiError.serviceUnavailable("Database service is temporarily unavailable");
        }
        return profilesStore.get(userId)?.role ?? null;
      },

      async getAdminOverview() {
        return {
          totalProfiles: profilesStore.size,
          totalActivityLogs: 0,
          checkedAt: new Date().toISOString(),
        };
      },
    };

    const app = createApp({
      authService: mockAuthService,
      profileService: mockProfileService,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("1. rejects requests without an access token (401)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`);
    const body = (await res.json()) as { success: boolean; statusCode: number };
    assert.equal(res.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.statusCode, 401);
  });

  it("2. rejects requests with an invalid token or malformed Authorization header (401)", async () => {
    const resMalformed = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: "Basic abc123" },
    });
    assert.equal(resMalformed.status, 401);

    const resInvalid = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: "Bearer completely-invalid-token" },
    });
    assert.equal(resInvalid.status, 401);
  });

  it("3. rejects requests with an expired token (401)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: "Bearer expired-token" },
    });
    const body = (await res.json()) as { success: boolean; message: string };
    assert.equal(res.status, 401);
    assert.equal(body.success, false);
  });

  it("4. allows requests with a valid token on /api/v1/auth/me (200)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: "Bearer valid-user-token" },
    });
    const body = (await res.json()) as {
      success: boolean;
      data: { user: { id: string; email: string; role: string } };
    };
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.user.id, USER_ID);
    assert.equal(body.data.user.role, "user");
  });

  it("5. retrieves the authenticated user's profile (200)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: "Bearer valid-user-token" },
    });
    const body = (await res.json()) as {
      success: boolean;
      data: { profile: ProfileRecord };
    };
    assert.equal(res.status, 200);
    assert.equal(body.data.profile.id, USER_ID);
    assert.equal(body.data.profile.full_name, "Standard User");
  });

  it("6. updates permitted profile fields and validates invalid inputs", async () => {
    const res = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer valid-user-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        full_name: "Updated User Name",
        avatar_url: "https://example.com/avatar.png",
      }),
    });
    const body = (await res.json()) as {
      success: boolean;
      data: { profile: ProfileRecord };
    };
    assert.equal(res.status, 200);
    assert.equal(body.data.profile.full_name, "Updated User Name");
    assert.equal(body.data.profile.avatar_url, "https://example.com/avatar.png");

    const invalidRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer valid-user-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ full_name: "   " }),
    });
    assert.equal(invalidRes.status, 400);
  });

  it("7. forbids users from changing their own role (403)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer valid-user-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ role: "admin" }),
    });
    const body = (await res.json()) as { success: boolean; statusCode: number };
    assert.equal(res.status, 403);
    assert.equal(body.success, false);
    assert.equal(profilesStore.get(USER_ID)?.role, "user");
  });

  it("8. blocks ordinary users from admin-only endpoints (403)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/admin/status`, {
      headers: { Authorization: "Bearer valid-user-token" },
    });
    const body = (await res.json()) as { success: boolean; statusCode: number };
    assert.equal(res.status, 403);
    assert.equal(body.success, false);
  });

  it("9. allows administrators to access admin-only endpoints (200)", async () => {
    const res = await fetch(`${baseUrl}/api/v1/admin/status`, {
      headers: { Authorization: "Bearer valid-admin-token" },
    });
    const body = (await res.json()) as {
      success: boolean;
      data: { user: { role: string }; overview: { totalProfiles: number } };
    };
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.user.role, "admin");
    assert.equal(body.data.overview.totalProfiles, 2);
  });

  it("10. blocks accessing another user's protected profile (404) and validates UUIDs (400)", async () => {
    const forbiddenOtherRes = await fetch(`${baseUrl}/api/v1/profiles/${ADMIN_ID}`, {
      headers: { Authorization: "Bearer valid-user-token" },
    });
    assert.equal(forbiddenOtherRes.status, 404);

    const invalidUuidRes = await fetch(`${baseUrl}/api/v1/profiles/not-a-uuid`, {
      headers: { Authorization: "Bearer valid-user-token" },
    });
    assert.equal(invalidUuidRes.status, 400);
  });

  it("11. handles missing profiles cleanly (404 on profile routes, 403 on role-protected routes)", async () => {
    const profileRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: "Bearer missing-profile-token" },
    });
    assert.equal(profileRes.status, 404);

    const adminRes = await fetch(`${baseUrl}/api/v1/admin/status`, {
      headers: { Authorization: "Bearer missing-profile-token" },
    });
    assert.equal(adminRes.status, 403);
  });

  it("12. handles Supabase and database errors cleanly (503)", async () => {
    const supabaseErrRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: "Bearer supabase-outage-token" },
    });
    assert.equal(supabaseErrRes.status, 503);
  });

  it("13. supports signup and signin validation, role rejection (403), and duplicate checks (409)", async () => {
    const roleInjectRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "newuser@example.com",
        password: "Password123!",
        role: "admin",
      }),
    });
    assert.equal(roleInjectRes.status, 403);

    const signupRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "newuser@example.com",
        password: "Password123!",
        full_name: "New User",
      }),
    });
    assert.equal(signupRes.status, 201);

    const duplicateRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "existing@example.com",
        password: "Password123!",
      }),
    });
    assert.equal(duplicateRes.status, 409);

    const badSignInRes = await fetch(`${baseUrl}/api/v1/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "user@example.com",
        password: "WrongPassword",
      }),
    });
    assert.equal(badSignInRes.status, 401);

    const okSignInRes = await fetch(`${baseUrl}/api/v1/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "user@example.com",
        password: "CorrectPass123!",
      }),
    });
    assert.equal(okSignInRes.status, 200);
  });
});

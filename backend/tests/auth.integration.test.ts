import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { app } from "../src/app.js";
import { closeDatabasePool, pool } from "../src/config/database.js";
import {
  createSupabaseUserClient,
  supabaseAdmin,
  supabasePublic,
} from "../src/config/supabase.js";
import type { ProfileRecord } from "../src/types/auth.types.js";

describe("Supabase Auth, Profiles, Role Authorization & RLS Live Integration", () => {
  let server: Server;
  let baseUrl: string;

  let normalUserId: string;
  let adminUserId: string;
  let normalAccessToken: string;
  let adminAccessToken: string;

  const createdUserIds: string[] = [];

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const normalEmail = `auth-test-user-${suffix}@example.com`;
    const adminEmail = `auth-test-admin-${suffix}@example.com`;
    const password = `TestPass!${suffix}#99`;

    const { data: userCreated, error: userCreateErr } =
      await supabaseAdmin.auth.admin.createUser({
        email: normalEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: "Integration Test User", role: "admin" },
      });
    assert.ifError(userCreateErr);
    assert.ok(userCreated.user);
    normalUserId = userCreated.user.id;
    createdUserIds.push(normalUserId);

    const { data: adminCreated, error: adminCreateErr } =
      await supabaseAdmin.auth.admin.createUser({
        email: adminEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: "Integration Test Admin" },
      });
    assert.ifError(adminCreateErr);
    assert.ok(adminCreated.user);
    adminUserId = adminCreated.user.id;
    createdUserIds.push(adminUserId);

    // Promote adminUserId directly in PostgreSQL; verify normalUserId defaulted to 'user'.
    const { rows: seededProfiles } = await pool.query<{ id: string; role: string }>(
      "SELECT id, role FROM public.profiles WHERE id = ANY($1::uuid[])",
      [[normalUserId, adminUserId]]
    );
    assert.equal(seededProfiles.length, 2, "Auth trigger should auto-create both profiles");
    const normalSeed = seededProfiles.find((r) => r.id === normalUserId);
    assert.equal(normalSeed?.role, "user", "Trigger must ignore client metadata role=admin");

    await pool.query("UPDATE public.profiles SET role = 'admin' WHERE id = $1", [adminUserId]);

    const { data: normalSession, error: normalSignInErr } =
      await supabasePublic.auth.signInWithPassword({
        email: normalEmail,
        password,
      });
    assert.ifError(normalSignInErr);
    assert.ok(normalSession.session?.access_token);
    normalAccessToken = normalSession.session.access_token;

    const { data: adminSession, error: adminSignInErr } =
      await supabasePublic.auth.signInWithPassword({
        email: adminEmail,
        password,
      });
    assert.ifError(adminSignInErr);
    assert.ok(adminSession.session?.access_token);
    adminAccessToken = adminSession.session.access_token;
  });

  after(async () => {
    for (const userId of createdUserIds) {
      await supabaseAdmin.auth.admin.deleteUser(userId);
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await closeDatabasePool();
  });

  it("verifies /api/v1/health stays healthy", async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    const body = (await res.json()) as {
      success: boolean;
      status: string;
      services: { database: string };
    };
    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.status, "healthy");
    assert.equal(body.services.database, "connected");
  });

  it("rejects missing and invalid real JWTs with 401", async () => {
    const missingRes = await fetch(`${baseUrl}/api/v1/auth/me`);
    assert.equal(missingRes.status, 401);

    const badJwt = `${normalAccessToken.slice(0, -6)}aaaaaa`;
    const invalidRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${badJwt}` },
    });
    assert.equal(invalidRes.status, 401);
  });

  it("authenticates real Supabase JWT and retrieves & updates own profile", async () => {
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${normalAccessToken}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as {
      data: { user: { id: string; role: string } };
    };
    assert.equal(meBody.data.user.id, normalUserId);
    assert.equal(meBody.data.user.role, "user");

    const profileRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: `Bearer ${normalAccessToken}` },
    });
    assert.equal(profileRes.status, 200);
    const profileBody = (await profileRes.json()) as {
      data: { profile: ProfileRecord };
    };
    assert.equal(profileBody.data.profile.full_name, "Integration Test User");

    const updateRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${normalAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        full_name: "Updated Integration User",
        avatar_url: "https://example.com/updated.png",
      }),
    });
    assert.equal(updateRes.status, 200);
    const updateBody = (await updateRes.json()) as {
      data: { profile: ProfileRecord };
    };
    assert.equal(updateBody.data.profile.full_name, "Updated Integration User");
    assert.equal(updateBody.data.profile.avatar_url, "https://example.com/updated.png");
  });

  it("blocks role escalation at both API and PostgreSQL RLS layers", async () => {
    const apiAttempt = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${normalAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ role: "admin" }),
    });
    assert.equal(apiAttempt.status, 403);

    const userClient = createSupabaseUserClient(normalAccessToken);
    const { error: rlsError } = await userClient
      .from("profiles")
      .update({ role: "admin" })
      .eq("id", normalUserId);
    assert.ok(rlsError, "RLS must reject self-promotion to admin");
  });

  it("enforces profile privacy and role-based admin authorization with RLS", async () => {
    const otherProfileRes = await fetch(`${baseUrl}/api/v1/profiles/${adminUserId}`, {
      headers: { Authorization: `Bearer ${normalAccessToken}` },
    });
    assert.equal(otherProfileRes.status, 404);

    const forbiddenAdminRes = await fetch(`${baseUrl}/api/v1/admin/status`, {
      headers: { Authorization: `Bearer ${normalAccessToken}` },
    });
    assert.equal(forbiddenAdminRes.status, 403);

    const adminStatusRes = await fetch(`${baseUrl}/api/v1/admin/status`, {
      headers: { Authorization: `Bearer ${adminAccessToken}` },
    });
    assert.equal(adminStatusRes.status, 200);
    const adminBody = (await adminStatusRes.json()) as {
      success: boolean;
      data: { user: { role: string }; overview: { totalProfiles: number } };
    };
    assert.equal(adminBody.success, true);
    assert.equal(adminBody.data.user.role, "admin");
    assert.ok(adminBody.data.overview.totalProfiles >= 2);

    const adminReadUserRes = await fetch(`${baseUrl}/api/v1/profiles/${normalUserId}`, {
      headers: { Authorization: `Bearer ${adminAccessToken}` },
    });
    assert.equal(adminReadUserRes.status, 200);
  });

  it("returns 404 when an authenticated user's profile row is missing", async () => {
    await pool.query("DELETE FROM public.profiles WHERE id = $1", [normalUserId]);

    const missingRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: `Bearer ${normalAccessToken}` },
    });
    assert.equal(missingRes.status, 404);
  });

  it("registers and signs in a new user via /api/v1/auth/signup and /api/v1/auth/signin", async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const email = `signup-endpoint-${suffix}@example.com`;
    const password = `SignUpPass!${suffix}`;

    const signUpRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        full_name: "Endpoint Signup User",
      }),
    });
    const signUpBody = (await signUpRes.json()) as {
      success: boolean;
      data: {
        user: { id: string; email: string; role: string };
        session: { access_token: string } | null;
      };
    };
    assert.equal(signUpRes.status, 201);
    assert.equal(signUpBody.success, true);
    assert.equal(signUpBody.data.user.role, "user");
    assert.ok(signUpBody.data.session?.access_token);
    createdUserIds.push(signUpBody.data.user.id);

    const signInRes = await fetch(`${baseUrl}/api/v1/auth/signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const signInBody = (await signInRes.json()) as {
      success: boolean;
      data: {
        user: { id: string; role: string };
        session: { access_token: string };
      };
    };
    assert.equal(signInRes.status, 200);
    assert.equal(signInBody.data.user.id, signUpBody.data.user.id);
    assert.ok(signInBody.data.session.access_token);

    const profileRes = await fetch(`${baseUrl}/api/v1/profiles/me`, {
      headers: { Authorization: `Bearer ${signInBody.data.session.access_token}` },
    });
    assert.equal(profileRes.status, 200);
  });
});

import { env } from "../config/env.js";
import {
  createSupabaseUserClient,
  supabaseAdmin,
  supabasePublic,
} from "../config/supabase.js";
import type {
  AuthenticatedUser,
  AuthResult,
  SignInInput,
  SignUpInput,
  UserRole,
} from "../types/auth.types.js";
import { ApiError } from "../utils/ApiError.js";

function isValidRole(value: unknown): value is UserRole {
  return value === "user" || value === "admin";
}

export interface AuthService {
  verifyAccessToken(token: string): Promise<AuthenticatedUser>;
  signUp(input: SignUpInput): Promise<AuthResult>;
  signIn(input: SignInInput): Promise<AuthResult>;
}

async function resolveTrustedRole(userId: string, accessToken: string): Promise<UserRole | null> {
  const userClient = createSupabaseUserClient(accessToken);
  const { data: profileRow, error: profileError } = await userClient
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) {
    throw ApiError.serviceUnavailable("Unable to verify user profile permissions");
  }

  return profileRow && isValidRole(profileRow.role) ? profileRow.role : null;
}

/**
 * Verifies a Supabase access token with Supabase Auth and resolves the caller's
 * trusted role from public.profiles (never from JWT metadata or request headers).
 */
export async function verifyAccessToken(token: string): Promise<AuthenticatedUser> {
  let authData: { user: { id: string; email?: string | null } | null };
  let authError: { message: string; status?: number } | null;

  try {
    const result = await supabaseAdmin.auth.getUser(token);
    authData = result.data;
    authError = result.error;
  } catch {
    throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
  }

  if (authError) {
    if (authError.status && authError.status >= 500) {
      throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
    }
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  if (!authData.user) {
    throw ApiError.unauthorized("Invalid or expired authentication token");
  }

  const role = await resolveTrustedRole(authData.user.id, token);

  return {
    id: authData.user.id,
    email: authData.user.email ?? null,
    role,
  };
}

/**
 * Registers a user in Supabase Auth (trigger auto-creates public.profiles with role='user')
 * and returns a session in non-production environments without hitting confirmation email limits.
 */
export async function signUpUser(input: SignUpInput): Promise<AuthResult> {
  if (env.isProduction) {
    let data: Awaited<ReturnType<typeof supabasePublic.auth.signUp>>["data"];
    let error: Awaited<ReturnType<typeof supabasePublic.auth.signUp>>["error"];

    try {
      const result = await supabasePublic.auth.signUp({
        email: input.email,
        password: input.password,
        options: input.full_name ? { data: { full_name: input.full_name } } : undefined,
      });
      data = result.data;
      error = result.error;
    } catch {
      throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
    }

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("already") || msg.includes("exists")) {
        throw ApiError.conflict("An account with this email already exists");
      }
      if (error.status && error.status >= 500) {
        throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
      }
      throw ApiError.badRequest(error.message);
    }

    if (!data.user) {
      throw ApiError.serviceUnavailable("Unable to complete registration");
    }

    const session = data.session
      ? {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
          token_type: data.session.token_type,
          expires_in: data.session.expires_in,
          expires_at: data.session.expires_at ?? null,
        }
      : null;

    const role = session ? await resolveTrustedRole(data.user.id, session.access_token) : "user";

    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? input.email,
        role,
      },
      session,
    };
  }

  // Non-production: create an auto-confirmed user via Admin API so dev/test avoids email rate limits.
  let createdData: Awaited<ReturnType<typeof supabaseAdmin.auth.admin.createUser>>["data"];
  let createError: Awaited<ReturnType<typeof supabaseAdmin.auth.admin.createUser>>["error"];

  try {
    const result = await supabaseAdmin.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: input.full_name ? { full_name: input.full_name } : undefined,
    });
    createdData = result.data;
    createError = result.error;
  } catch {
    throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
  }

  if (createError) {
    const msg = createError.message.toLowerCase();
    if (msg.includes("already") || msg.includes("exists") || createError.status === 422) {
      throw ApiError.conflict("An account with this email already exists");
    }
    if (createError.status && createError.status >= 500) {
      throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
    }
    throw ApiError.badRequest(createError.message);
  }

  if (!createdData.user) {
    throw ApiError.serviceUnavailable("Unable to complete registration");
  }

  return signInUser({ email: input.email, password: input.password });
}

/**
 * Authenticates an existing user against Supabase Auth and returns their session and trusted DB role.
 */
export async function signInUser(input: SignInInput): Promise<AuthResult> {
  let data: Awaited<ReturnType<typeof supabasePublic.auth.signInWithPassword>>["data"];
  let error: Awaited<ReturnType<typeof supabasePublic.auth.signInWithPassword>>["error"];

  try {
    const result = await supabasePublic.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });
    data = result.data;
    error = result.error;
  } catch {
    throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
  }

  if (error) {
    const msg = error.message.toLowerCase();
    if (error.status && error.status >= 500) {
      throw ApiError.serviceUnavailable("Authentication service temporarily unavailable");
    }
    if (msg.includes("not confirmed")) {
      throw ApiError.forbidden("Email address is not confirmed");
    }
    throw ApiError.unauthorized("Invalid email or password");
  }

  if (!data.user || !data.session) {
    throw ApiError.unauthorized("Invalid email or password");
  }

  const role = await resolveTrustedRole(data.user.id, data.session.access_token);

  return {
    user: {
      id: data.user.id,
      email: data.user.email ?? input.email,
      role,
    },
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
      token_type: data.session.token_type,
      expires_in: data.session.expires_in,
      expires_at: data.session.expires_at ?? null,
    },
  };
}

export const defaultAuthService: AuthService = {
  verifyAccessToken,
  signUp: signUpUser,
  signIn: signInUser,
};

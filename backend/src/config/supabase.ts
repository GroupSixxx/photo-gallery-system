import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env.js";

const serverClientOptions = {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
} as const;

/**
 * Administrative Supabase client using the service-role key.
 * Must only be used in backend services and never exposed to frontend code.
 */
export const supabaseAdmin: SupabaseClient = createClient(
  env.supabaseUrl,
  env.supabaseServiceRoleKey,
  serverClientOptions
);

/**
 * Public Supabase client using the anon/publishable key.
 */
export const supabasePublic: SupabaseClient = createClient(
  env.supabaseUrl,
  env.supabaseAnonKey,
  serverClientOptions
);

/**
 * Creates a request-scoped Supabase client authenticated as the caller's JWT
 * so PostgreSQL Row Level Security (RLS) policies are enforced per user.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    ...serverClientOptions,
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

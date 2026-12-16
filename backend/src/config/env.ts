import dotenv from "dotenv";
import path from "node:path";

// Load root .env first (if present), then local backend/.env overrides without clobbering existing process.env.
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

type NodeEnvironment = "development" | "test" | "production";

function parseNodeEnv(value: string | undefined): NodeEnvironment {
  if (value === "production" || value === "test") {
    return value;
  }
  return "development";
}

function parsePort(value: string | undefined): number {
  if (!value) {
    return 4000;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("Environment variable BACKEND_PORT/PORT must be a valid TCP port (1-65535).");
  }
  return port;
}

function requireNonEmpty(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function validateHttpUrl(name: string, value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Environment variable ${name} must be a valid URL.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Environment variable ${name} must use http or https protocol.`);
  }
  return value;
}

function validatePostgresUrl(name: string, value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Environment variable ${name} must be a valid PostgreSQL connection URI.`);
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`Environment variable ${name} must use postgresql:// or postgres:// scheme.`);
  }
  return value;
}

function parseCorsOrigins(raw: string | undefined, nodeEnv: NodeEnvironment): string[] {
  const value = raw?.trim();
  if (!value) {
    if (nodeEnv === "production") {
      throw new Error("Missing required environment variable in production: CORS_ORIGIN");
    }
    return ["http://localhost:5173"];
  }

  const origins = value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (nodeEnv === "production" && origins.includes("*")) {
    throw new Error("CORS_ORIGIN cannot contain wildcard '*' in production.");
  }

  return origins;
}

const nodeEnv = parseNodeEnv(process.env.NODE_ENV);
const port = parsePort(process.env.BACKEND_PORT ?? process.env.PORT);

const supabaseUrl = validateHttpUrl("SUPABASE_URL", requireNonEmpty("SUPABASE_URL"));
const supabaseAnonKey = requireNonEmpty("SUPABASE_ANON_KEY");
const supabaseServiceRoleKey = requireNonEmpty("SUPABASE_SERVICE_ROLE_KEY");
const databaseUrl = validatePostgresUrl("DATABASE_URL", requireNonEmpty("DATABASE_URL"));

const rawDirectUrl = process.env.DIRECT_URL?.trim();
const directUrl = rawDirectUrl ? validatePostgresUrl("DIRECT_URL", rawDirectUrl) : undefined;

const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGIN, nodeEnv);

export const env = {
  nodeEnv,
  isProduction: nodeEnv === "production",
  port,
  corsOrigins,
  supabaseUrl,
  supabaseAnonKey,
  supabaseServiceRoleKey,
  databaseUrl,
  directUrl,
} as const;

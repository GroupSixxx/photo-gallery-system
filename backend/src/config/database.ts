import { Pool } from "pg";
import { env } from "./env.js";

function shouldUseSsl(connectionString: string): boolean {
  try {
    const hostname = new URL(connectionString).hostname;
    return hostname !== "localhost" && hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: shouldUseSsl(env.databaseUrl) ? { rejectUnauthorized: false } : false,
});

pool.on("error", (error) => {
  console.error(`[database] Unexpected PostgreSQL pool error: ${error.message}`);
});

export interface DatabaseHealthResult {
  connected: boolean;
  latencyMs?: number;
  error?: string;
}

/**
 * Executes a lightweight query against PostgreSQL to verify connectivity.
 */
export async function checkDatabaseConnection(): Promise<DatabaseHealthResult> {
  const startedAt = Date.now();
  try {
    await pool.query("SELECT 1");
    return {
      connected: true,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Database connection failed";
    return {
      connected: false,
      error: message,
    };
  }
}

/**
 * Gracefully drains and closes all PostgreSQL connections on server shutdown.
 */
export async function closeDatabasePool(): Promise<void> {
  await pool.end();
}

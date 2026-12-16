import fs from "node:fs/promises";
import path from "node:path";
import { Client } from "pg";
import { env } from "../config/env.js";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "../supabase/migrations");

function shouldUseSsl(connectionString: string): boolean {
  try {
    const hostname = new URL(connectionString).hostname;
    return hostname !== "localhost" && hostname !== "127.0.0.1";
  } catch {
    return true;
  }
}

async function runMigrations(): Promise<void> {
  const connectionString = env.directUrl ?? env.databaseUrl;
  const client = new Client({
    connectionString,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : false,
  });

  await client.connect();
  console.log("[migrate] Connected to PostgreSQL.");

  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS supabase_migrations;
      CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    const entries = await fs.readdir(MIGRATIONS_DIR, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));

    if (files.length === 0) {
      console.log("[migrate] No SQL migration files found.");
      return;
    }

    const { rows } = await client.query<{ version: string }>(
      "SELECT version FROM supabase_migrations.schema_migrations"
    );
    const applied = new Set(rows.map((row) => row.version));

    for (const fileName of files) {
      if (applied.has(fileName)) {
        console.log(`[migrate] Skipping already applied: ${fileName}`);
        continue;
      }

      const filePath = path.join(MIGRATIONS_DIR, fileName);
      const sql = await fs.readFile(filePath, "utf8");

      console.log(`[migrate] Applying ${fileName}...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ($1)",
          [fileName]
        );
        await client.query("COMMIT");
        console.log(`[migrate] Applied ${fileName}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }

    console.log("[migrate] All migrations are up to date.");
  } finally {
    await client.end();
  }
}

runMigrations().catch((error) => {
  const message = error instanceof Error ? error.message : "Migration failed";
  console.error(`[migrate] Error: ${message}`);
  process.exit(1);
});

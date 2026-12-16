import { app } from "./app.js";
import { closeDatabasePool } from "./config/database.js";
import { env } from "./config/env.js";

const server = app.listen(env.port, () => {
  console.log(
    `[backend] Server running on http://localhost:${env.port} (${env.nodeEnv})`
  );
});

async function shutdown(signal: string): Promise<void> {
  console.log(`[backend] Received ${signal}, shutting down gracefully.`);
  server.close(async (closeError) => {
    if (closeError) {
      console.error(`[backend] Error closing HTTP server: ${closeError.message}`);
    }
    try {
      await closeDatabasePool();
    } catch (poolError) {
      const message = poolError instanceof Error ? poolError.message : "Unknown pool shutdown error";
      console.error(`[backend] Error closing PostgreSQL pool: ${message}`);
    }
    process.exit(closeError ? 1 : 0);
  });
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});

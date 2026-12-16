import { env } from "./config/env.js";

function startWorker(): void {
  console.log(
    `[worker] ${env.workerName} initialized in ${env.nodeEnv} mode (awaiting job queue integration in a later phase).`
  );
}

startWorker();

// Keep the process alive in development/container mode until terminated.
const keepAliveInterval = setInterval(() => {}, 60_000);

function shutdown(signal: string): void {
  console.log(`[worker] Received ${signal}, shutting down cleanly.`);
  clearInterval(keepAliveInterval);
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

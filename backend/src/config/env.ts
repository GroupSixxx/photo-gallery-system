import dotenv from "dotenv";
import path from "node:path";

// Load root .env first (if present), then local backend/.env overrides if present.
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

const parsedPort = Number(process.env.BACKEND_PORT ?? process.env.PORT ?? 4000);

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 4000,
};

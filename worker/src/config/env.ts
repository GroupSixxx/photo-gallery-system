import dotenv from "dotenv";
import path from "node:path";

// Load root .env first (if present), then local worker/.env overrides if present.
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  workerName: process.env.WORKER_NAME ?? "image-processing-worker",
};

import type { Request, Response } from "express";
import { env } from "../config/env.js";

/**
 * Returns service status metadata for readiness and liveness checks.
 */
export function getHealth(_req: Request, res: Response): void {
  res.status(200).json({
    status: "ok",
    service: "photo-gallery-backend",
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  });
}

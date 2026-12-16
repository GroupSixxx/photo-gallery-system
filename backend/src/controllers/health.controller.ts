import type { NextFunction, Request, Response } from "express";
import { getHealthStatus } from "../services/health.service.js";

/**
 * Handles health-check requests and reports live API and database readiness.
 */
export async function getHealth(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const report = await getHealthStatus();
    res.status(report.statusCode).json(report.body);
  } catch (error) {
    next(error);
  }
}

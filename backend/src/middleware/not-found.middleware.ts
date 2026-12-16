import type { NextFunction, Request, Response } from "express";
import { ApiError } from "../utils/ApiError.js";

/**
 * Forwards unmatched routes to the centralized error handler as 404 responses.
 */
export function notFoundHandler(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const path = req.originalUrl.split("?")[0];
  next(ApiError.notFound(`Route ${req.method} ${path} not found`));
}

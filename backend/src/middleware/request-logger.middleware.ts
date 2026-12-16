import type { NextFunction, Request, Response } from "express";

/**
 * Logs structured HTTP request metadata without recording headers, query secrets, or bodies.
 */
export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const startedAt = process.hrtime.bigint();
  const path = req.originalUrl.split("?")[0];

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const entry = {
      timestamp: new Date().toISOString(),
      method: req.method,
      path,
      statusCode: res.statusCode,
      durationMs: Number(durationMs.toFixed(2)),
    };
    console.log(JSON.stringify(entry));
  });

  next();
}

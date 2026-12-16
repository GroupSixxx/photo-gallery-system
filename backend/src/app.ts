import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { notFoundHandler } from "./middleware/not-found.middleware.js";
import { requestLogger } from "./middleware/request-logger.middleware.js";
import { healthRouter } from "./routes/health.routes.js";
import {
  createApiV1Router,
  type ApiRouterDependencies,
} from "./routes/index.js";
import { ApiError } from "./utils/ApiError.js";

export function createApp(deps: ApiRouterDependencies = {}): Express {
  const app = express();

  // Security headers
  app.use(helmet());

  // Origin-restricted CORS policy
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(ApiError.forbidden("Origin not allowed by CORS policy"));
      },
      credentials: true,
    })
  );

  // Request body parsing with size limits
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true, limit: "1mb" }));

  // Structured request logging (redacted of headers/bodies)
  app.use(requestLogger);

  // Versioned API routes + backwards-compatible /api/health alias
  app.use("/api/v1", createApiV1Router(deps));
  app.use("/api", healthRouter);

  // Fallback 404 and centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();

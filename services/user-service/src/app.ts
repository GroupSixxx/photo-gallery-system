import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { config } from './config';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestContext } from './middleware/request-context';
import { healthRouter } from './routes/health.routes';
import { internalRouter } from './routes/internal.routes';
import { userRouter } from './routes/user.routes';

/**
 * Build the Express application.
 *
 * Exported as a factory so tests can instantiate an isolated app; the default
 * `app` instance is what server.ts listens with. This factory never starts
 * background workers or connects to RabbitMQ; Part 2 consumer startup belongs
 * in server.ts only.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');

  // Only trust X-Forwarded-* when explicitly deployed behind a known proxy,
  // otherwise clients could spoof their IP to bypass IP-based rate limiting.
  if (config.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  app.use(requestContext);
  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins.includes('*') ? true : config.corsOrigins,
      methods: ['GET', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      maxAge: 600,
    }),
  );
  // Request size limit protects against oversized JSON payloads.
  app.use(express.json({ limit: '16kb' }));

  app.use('/health', healthRouter);
  app.use('/api/v1/users', userRouter);
  app.use('/internal/v1', internalRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();

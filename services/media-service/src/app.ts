import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import { logger } from './lib/logger';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestIdMiddleware } from './middleware/request-id';
import { healthRouter } from './routes/health.routes';
import { internalRouter } from './routes/internal.routes';
import { mediaRouter } from './routes/media.routes';

export function createApp(): express.Express {
  const app = express();

  app.disable('x-powered-by');
  if (config.TRUST_PROXY) {
    app.set('trust proxy', true);
  }

  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOriginsList.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Authorization',
        'Content-Type',
        'X-Request-Id',
        'X-Share-Token',
        'X-Share-Album-Id',
      ],
    }),
  );
  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/health' || req.path === '/health/ready') {
        return;
      }
      logger.info('HTTP request', {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  app.use('/health', healthRouter);
  app.use('/api/v1/media-items', mediaRouter);
  app.use('/internal/v1', internalRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

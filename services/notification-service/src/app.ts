import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import {
  listNotificationsController,
  livenessController,
  markNotificationReadController,
  readinessController,
} from './controllers/notification.controller';
import { authenticate } from './middleware/authenticate';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestIdMiddleware } from './middleware/request-id';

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
      methods: ['GET', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    }),
  );
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', livenessController);
  app.get('/health/ready', readinessController);

  const notificationsRouter = express.Router();
  notificationsRouter.use(authenticate);
  notificationsRouter.get('/', listNotificationsController);
  notificationsRouter.patch('/:notificationId/read', markNotificationReadController);

  app.use('/api/v1/notifications', notificationsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

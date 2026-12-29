import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config';
import {
  exportAdminReportController,
  exportReportController,
  getActivityController,
  getAdminOverviewController,
  getStorageController,
  getSummaryController,
  livenessController,
  readinessController,
} from './controllers/reporting.controller';
import { authenticate, requireRole } from './middleware/authenticate';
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
      methods: ['GET', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    }),
  );
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', livenessController);
  app.get('/health/ready', readinessController);

  // D-14 v1 scope: user-owned reports only (no system-wide admin endpoints).
  const reportsRouter = express.Router();
  reportsRouter.use(authenticate);
  reportsRouter.get('/summary', getSummaryController);
  reportsRouter.get('/activity', getActivityController);
  reportsRouter.get('/storage', getStorageController);
  reportsRouter.get('/export', exportReportController);
  reportsRouter.get('/admin/overview', requireRole('ADMIN'), getAdminOverviewController);
  reportsRouter.get('/admin/export', requireRole('ADMIN'), exportAdminReportController);

  app.use('/api/v1/reports', reportsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

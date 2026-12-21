import { Router } from 'express';
import { livenessController, readinessController } from '../controllers/health.controller';

export const healthRouter = Router();

healthRouter.get('/', livenessController);
healthRouter.get('/ready', readinessController);

import { Router } from 'express';
import { healthController } from '../controllers/health.controller';

export const healthRouter = Router();

/**
 * GET /health — liveness probe. Succeeds as long as the process can serve
 * HTTP and intentionally does not touch dependencies.
 */
healthRouter.get('/', healthController.liveness);

/**
 * GET /health/ready — readiness probe. Returns 200 only when PostgreSQL,
 * Redis (when rate limiting is enabled), the media.deleted consumer and the
 * album event publisher are all ready.
 */
healthRouter.get('/ready', healthController.readiness);

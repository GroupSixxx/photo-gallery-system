import { Router } from 'express';
import { healthController } from '../controllers/health.controller';

export const healthRouter = Router();

/**
 * GET /health — liveness probe.
 * Succeeds as long as the Node.js process can serve HTTP. It intentionally
 * does not touch dependencies so an orchestrator does not restart the service
 * during a transient database/Redis outage.
 */
healthRouter.get('/', healthController.liveness);

/**
 * GET /health/ready — readiness probe.
 * Returns 200 only when PostgreSQL and (when rate limiting is enabled) Redis
 * are usable; otherwise 503 with per-dependency up/down flags.
 */
healthRouter.get('/ready', healthController.readiness);

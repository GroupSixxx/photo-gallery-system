import { Router } from 'express';
import { healthController } from '../controllers/health.controller';

export const healthRouter = Router();

/**
 * GET /health — liveness probe.
 * Succeeds as long as the Node.js process can serve HTTP. Never touches
 * PostgreSQL, Redis, RabbitMQ, or upstream HTTP services.
 */
healthRouter.get('/', healthController.liveness);

/**
 * GET /health/ready — readiness probe.
 * Returns 200 only when PostgreSQL, Redis (if enabled), and RabbitMQ
 * publisher/consumers are ready; otherwise 503 with safe up/down flags.
 */
healthRouter.get('/ready', healthController.readiness);

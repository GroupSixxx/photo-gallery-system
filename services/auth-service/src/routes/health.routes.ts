import { Router } from 'express';
import { checkReadiness } from '../services/health.service';

export const healthRouter = Router();

/**
 * GET /health — liveness probe.
 * Succeeds as long as the Node.js process can serve HTTP. It intentionally
 * does not touch dependencies so an orchestrator does not restart the service
 * during a transient database/Redis outage.
 */
healthRouter.get('/', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'auth-service',
    version: '0.1.0',
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /health/ready — readiness probe.
 * Returns 200 only when PostgreSQL, Redis and the RabbitMQ publisher are
 * usable; otherwise 503 with per-dependency up/down flags (no diagnostics).
 */
healthRouter.get('/ready', async (_req, res) => {
  const report = await checkReadiness();
  res.status(report.ready ? 200 : 503).json({
    status: report.ready ? 'ready' : 'not_ready',
    service: 'auth-service',
    checks: report.checks,
    timestamp: new Date().toISOString(),
  });
});

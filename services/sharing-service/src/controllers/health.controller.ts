import type { Request, Response } from 'express';
import { checkReadiness } from '../services/health.service';

export const healthController = {
  /** Liveness probe: confirms the Express process can accept HTTP requests. */
  liveness(_req: Request, res: Response): void {
    res.status(200).json({
      status: 'ok',
      service: 'sharing-service',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  },

  /** Readiness probe: confirms PostgreSQL, Redis, and RabbitMQ are usable. */
  async readiness(_req: Request, res: Response): Promise<void> {
    const report = await checkReadiness();
    res.status(report.ready ? 200 : 503).json({
      status: report.ready ? 'ready' : 'not_ready',
      checks: report.checks,
    });
  },
};

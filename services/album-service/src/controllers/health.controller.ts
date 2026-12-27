import type { Request, Response } from 'express';
import { checkReadiness } from '../services/health.service';

export const healthController = {
  liveness(_req: Request, res: Response): void {
    res.status(200).json({
      status: 'ok',
      service: 'album-service',
      version: '0.1.0',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  },

  async readiness(_req: Request, res: Response): Promise<void> {
    const report = await checkReadiness();
    res.status(report.ready ? 200 : 503).json({
      status: report.ready ? 'ready' : 'not_ready',
      service: 'album-service',
      checks: report.checks,
      timestamp: new Date().toISOString(),
    });
  },
};

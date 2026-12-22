import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { reportingConsumer } from '../consumers/rabbitmq.consumer';
import { checkDatabaseHealth } from '../lib/prisma';
import { reportingService } from '../services/reporting.service';
import { Errors } from '../utils/errors';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const activityQuerySchema = z.object({
  from: z.string().regex(datePattern, 'from must be YYYY-MM-DD').optional(),
  to: z.string().regex(datePattern, 'to must be YYYY-MM-DD').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export function livenessController(_req: Request, res: Response): void {
  res.status(200).json({ status: 'ok', service: 'reporting-service' });
}

export async function readinessController(_req: Request, res: Response): Promise<void> {
  const databaseUp = await checkDatabaseHealth();
  const rabbitmqUp = reportingConsumer.isReady();
  const ready = databaseUp && rabbitmqUp;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: databaseUp ? 'up' : 'down',
      rabbitmq: rabbitmqUp ? 'up' : 'down',
    },
  });
}

export async function getSummaryController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const data = await reportingService.getSummary(auth.sub);
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

export async function getActivityController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = activityQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);
    const result = await reportingService.getActivity({
      userId: auth.sub,
      ...parsed.data,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getStorageController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const data = await reportingService.getStorage(auth.sub);
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

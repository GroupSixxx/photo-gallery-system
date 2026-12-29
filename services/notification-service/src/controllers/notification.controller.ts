import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { notificationConsumer } from '../consumers/rabbitmq.consumer';
import { checkDatabaseHealth } from '../lib/prisma';
import { notificationService } from '../services/notification.service';
import { Errors } from '../utils/errors';

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const notificationIdParamsSchema = z.object({
  notificationId: z.uuid('notificationId must be a valid UUID.'),
});

export function livenessController(_req: Request, res: Response): void {
  res.status(200).json({ status: 'ok', service: 'notification-service' });
}

export async function readinessController(_req: Request, res: Response): Promise<void> {
  const databaseUp = await checkDatabaseHealth();
  const rabbitmqUp = notificationConsumer.isReady();
  const ready = databaseUp && rabbitmqUp;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: databaseUp ? 'up' : 'down',
      rabbitmq: rabbitmqUp ? 'up' : 'down',
    },
  });
}

export async function listNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);

    const result = await notificationService.listOwnNotifications({
      userId: auth.sub,
      page: parsed.data.page,
      limit: parsed.data.limit,
      unreadOnly: parsed.data.unreadOnly,
    });
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function markNotificationReadController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth;
    if (!auth) throw Errors.unauthenticated();
    const parsed = notificationIdParamsSchema.safeParse(req.params);
    if (!parsed.success) throw Errors.validation(parsed.error.issues);

    const data = await notificationService.markNotificationRead({
      notificationId: parsed.data.notificationId,
      callerId: auth.sub,
    });
    res.status(200).json({ data });
  } catch (error) {
    next(error);
  }
}

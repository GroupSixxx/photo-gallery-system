import type { Request, Response } from 'express';
import { mediaStorage } from '../lib/minio';
import { checkDatabaseHealth } from '../lib/prisma';
import { isEventPublisherReady } from '../lib/rabbitmq';

export function livenessController(_req: Request, res: Response): void {
  res.status(200).json({
    status: 'ok',
    service: 'media-service',
  });
}

export async function readinessController(_req: Request, res: Response): Promise<void> {
  const [databaseUp, storageUp] = await Promise.all([
    checkDatabaseHealth(),
    mediaStorage.checkHealth(),
  ]);
  const rabbitmqUp = isEventPublisherReady();
  const ready = databaseUp && storageUp && rabbitmqUp;

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: databaseUp ? 'up' : 'down',
      storage: storageUp ? 'up' : 'down',
      rabbitmq: rabbitmqUp ? 'up' : 'down',
    },
  });
}

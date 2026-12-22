import './load-env';
import type { Server } from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { outboxDispatcher } from './events/outbox-dispatcher';
import { logger } from './lib/logger';
import { closeStorageClient } from './lib/minio';
import { connectDatabase, disconnectDatabase } from './lib/prisma';
import { connectEventPublisher } from './lib/rabbitmq';

async function bootstrap(): Promise<void> {
  await connectDatabase();

  try {
    await connectEventPublisher();
  } catch (error) {
    // Allow startup even if RabbitMQ is momentarily starting; outbox dispatcher retries.
    logger.warn('Initial RabbitMQ connection failed; outbox dispatcher will retry', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }

  outboxDispatcher.start();

  const app = createApp();
  const server: Server = app.listen(config.PORT, () => {
    logger.info('Media Service listening', {
      port: config.PORT,
      env: config.NODE_ENV,
      bucket: config.MINIO_BUCKET,
      exchange: config.RABBITMQ_EXCHANGE,
    });
  });

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutting down Media Service', { signal });

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    await outboxDispatcher.stop();
    closeStorageClient();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

bootstrap().catch((error) => {
  logger.error('Fatal startup error', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

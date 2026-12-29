import './load-env';
import type { Server } from 'node:http';
import { createApp } from './app';
import { config } from './config';
import { reportingConsumer } from './consumers/rabbitmq.consumer';
import { logger } from './lib/logger';
import { connectDatabase, disconnectDatabase } from './lib/prisma';

async function bootstrap(): Promise<void> {
  await connectDatabase();

  try {
    await reportingConsumer.start();
  } catch (error) {
    logger.warn('Initial RabbitMQ consumer startup failed; scheduling reconnect', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
    reportingConsumer.scheduleReconnect();
  }

  const app = createApp();
  const server: Server = app.listen(config.PORT, () => {
    logger.info('Reporting Service listening', { port: config.PORT, env: config.NODE_ENV });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('Shutting down Reporting Service', { signal });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await reportingConsumer.stop();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((error) => {
  logger.error('Fatal startup error', { reason: error instanceof Error ? error.message : 'unknown' });
  process.exit(1);
});

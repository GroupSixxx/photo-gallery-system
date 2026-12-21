import './load-env';
import { app } from './app';
import { config } from './config';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { closeEventPublisher, connectEventPublisher } from './lib/rabbitmq';
import { redis } from './lib/redis';

/**
 * Retry the RabbitMQ publisher connection a few times during startup.
 * Event publishing is best-effort (see lib/rabbitmq.ts): if the broker is
 * still unreachable the service still starts, readiness reports RabbitMQ as
 * down, and publishEvent retries lazily on later requests.
 */
async function connectRabbitWithRetry(attempts: number): Promise<void> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await connectEventPublisher();
      logger.info('RabbitMQ event publisher connected');
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown';
      logger.warn('RabbitMQ connection failed', { attempt, attempts, reason });
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
  }
  logger.warn('Starting without an active RabbitMQ connection; domain events may be lost until reconnected');
}

async function main(): Promise<void> {
  // Fail fast when core dependencies (PostgreSQL, Redis) are unreachable so
  // Docker's restart policy / Compose dependency conditions can recover.
  await prisma.$connect();
  logger.info('PostgreSQL connection established');

  await redis.ping();
  logger.info('Redis connection established');

  await connectRabbitWithRetry(5);

  const server = app.listen(config.PORT, () => {
    logger.info('Authentication Service listening', {
      port: config.PORT,
      environment: config.NODE_ENV,
    });
  });

  // Slowloris protection: bound how long a request may take to complete.
  server.requestTimeout = 30_000;
  server.headersTimeout = 35_000;

  const shutdown = (signal: NodeJS.Signals): void => {
    logger.info('Shutdown signal received', { signal });

    server.close(() => {
      void (async () => {
        await closeEventPublisher();
        try {
          await redis.quit();
        } catch {
          // Ignore errors while closing an already-broken connection.
        }
        await prisma.$disconnect();
        process.exit(0);
      })();
    });

    // Force-exit if in-flight connections prevent a graceful close.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  logger.error('Failed to start Authentication Service', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

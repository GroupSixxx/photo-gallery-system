import './load-env';
import { app } from './app';
import { config } from './config';
import { outboxDispatcher } from './events/outbox-dispatcher';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { closeEventPublisher, connectEventPublisher } from './lib/rabbitmq';
import { redis } from './lib/redis';

/**
 * Attempt an initial RabbitMQ publisher connection a few times during startup.
 * If the broker is still unreachable the service still starts: readiness
 * reports RabbitMQ as down, auth requests keep writing outbox rows
 * transactionally, and the outbox dispatcher keeps retrying the connection.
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
  logger.warn(
    'Starting without an active RabbitMQ connection; outbox events remain durable and will publish after reconnect',
  );
}

async function main(): Promise<void> {
  // Fail fast when core dependencies (PostgreSQL, Redis) are unreachable so
  // Docker's restart policy / Compose dependency conditions can recover.
  await prisma.$connect();
  logger.info('PostgreSQL connection established');

  await redis.ping();
  logger.info('Redis connection established');

  await connectRabbitWithRetry(5);

  // Start outbox dispatch only after PostgreSQL is initialized and never from
  // the Express app factory, so tests that import `app` do not start a
  // background publisher implicitly.
  outboxDispatcher.start();
  logger.info('Outbox dispatcher started');

  const server = app.listen(config.PORT, () => {
    logger.info('Authentication Service listening', {
      port: config.PORT,
      environment: config.NODE_ENV,
    });
  });

  // Slowloris protection: bound how long a request may take to complete.
  server.requestTimeout = 30_000;
  server.headersTimeout = 35_000;

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutdown signal received', { signal });

    // Stop claiming new outbox rows immediately; the in-flight publish is
    // allowed to finish within the confirm timeout.
    const dispatcherStopped = outboxDispatcher.stop(config.OUTBOX_CONFIRM_TIMEOUT_MS + 1_000);

    server.close(() => {
      void (async () => {
        const stopped = await dispatcherStopped;
        if (!stopped) {
          // Closing RabbitMQ aborts a hung confirm so the dispatcher can
          // release/retry the row instead of leaking an unresolved promise.
          await closeEventPublisher();
          await outboxDispatcher.waitForStopped(2_000);
        } else {
          await closeEventPublisher();
        }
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
    setTimeout(() => process.exit(1), 15_000).unref();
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

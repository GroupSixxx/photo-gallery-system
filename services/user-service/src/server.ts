import './load-env';
import { app } from './app';
import { config } from './config';
import { authEventsConsumer } from './consumers/auth-events.consumer';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { redis } from './lib/redis';
import { runShutdown } from './lib/shutdown';

async function main(): Promise<void> {
  // Fail fast when core dependencies are unreachable so Docker's restart
  // policy / Compose dependency conditions can recover.
  await prisma.$connect();
  logger.info('PostgreSQL connection established');

  if (config.RATE_LIMIT_ENABLED) {
    await redis.ping();
    logger.info('Redis connection established');
  } else {
    logger.warn('Redis-backed rate limiting is disabled');
  }

  // Start the Auth event consumer only from the server entrypoint, never from
  // the Express app factory. Startup retries are bounded; if the broker is
  // still unavailable the consumer keeps reconnecting in the background and
  // readiness stays down without preventing the HTTP server from starting.
  await authEventsConsumer.start();
  if (authEventsConsumer.isReady()) {
    logger.info('Auth events consumer connected');
  } else {
    logger.warn('Auth events consumer is not ready yet; will keep reconnecting');
  }

  const server = app.listen(config.PORT, () => {
    logger.info('User Service listening', {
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

    // Stop accepting new messages immediately; in-flight handlers get a
    // bounded drain window before the channel/connection are closed.
    const consumerStopped = authEventsConsumer.stop();

    // Stop accepting new HTTP requests immediately as well. Cleanup waits for
    // both the consumer drain and the HTTP server close before releasing
    // Prisma/Redis, without an unhandled rejection if a cleanup step fails.
    const httpClosed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    void runShutdown(
      {
        stopConsumer: () => consumerStopped,
        closeHttpServer: () => httpClosed,
        closeRedis: async () => {
          try {
            await redis.quit();
          } catch {
            redis.disconnect();
          }
        },
        disconnectPrisma: () => prisma.$disconnect(),
      },
      {
        log: logger,
        exit: (code) => process.exit(code),
      },
    ).catch((error: unknown) => {
      logger.error('Unexpected shutdown failure', {
        reason: error instanceof Error ? error.message : 'unknown',
      });
      process.exit(1);
    });

    // Force-exit if in-flight connections prevent a graceful close.
    setTimeout(() => process.exit(1), 15_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  logger.error('Failed to start User Service', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

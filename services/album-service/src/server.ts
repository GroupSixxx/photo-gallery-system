import './load-env';
import { app } from './app';
import { config } from './config';
import { mediaEventsConsumer } from './consumers/media-events.consumer';
import { outboxDispatcher } from './events/outbox-dispatcher';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { connectEventPublisher } from './lib/rabbitmq';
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

  // Start the media.deleted consumer only from the server entrypoint, never
  // from the Express app factory. Startup retries are bounded; if the broker
  // is still unavailable the consumer keeps reconnecting in the background
  // and readiness stays down without preventing the HTTP server from starting.
  await mediaEventsConsumer.start();
  if (mediaEventsConsumer.isReady()) {
    logger.info('Media events consumer connected');
  } else {
    logger.warn('Media events consumer is not ready yet; will keep reconnecting');
  }

  // Establish the outbox publisher connection eagerly for readiness. If the
  // broker is momentarily unavailable the dispatcher retries on its loop.
  try {
    await connectEventPublisher();
  } catch (error) {
    logger.warn('Initial RabbitMQ publisher connection failed; outbox dispatcher will retry', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }

  outboxDispatcher.start();

  const server = app.listen(config.PORT, () => {
    logger.info('Album Service listening', {
      port: config.PORT,
      environment: config.NODE_ENV,
    });
  });

  // Slowloris protection: bound how long a request may take to complete.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 30_000;

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('Shutdown signal received', { signal });

    // Stop accepting new messages/events and HTTP requests, then release
    // dependencies only after the consumer, outbox loop and HTTP server have
    // drained or timed out.
    const httpClosed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    void runShutdown(
      {
        stopConsumer: () => mediaEventsConsumer.stop(),
        stopOutbox: async () => {
          await outboxDispatcher.stop();
        },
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
  logger.error('Failed to start Album Service', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

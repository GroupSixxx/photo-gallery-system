import './load-env';
import { app } from './app';
import { config } from './config';
import {
  albumEventsConsumer,
  mediaEventsConsumer,
} from './consumers/target-events.consumer';
import { outboxDispatcher } from './events/outbox-dispatcher';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { connectEventPublisher } from './lib/rabbitmq';
import { redis } from './lib/redis';
import { runShutdown } from './lib/shutdown';

async function main(): Promise<void> {
  await prisma.$connect();
  logger.info('PostgreSQL connection established');

  if (config.RATE_LIMIT_ENABLED) {
    await redis.ping();
    logger.info('Redis connection established');
  } else {
    logger.warn('Redis-backed rate limiting is disabled');
  }

  // Start target-deletion consumers only from the server entrypoint, never from
  // the Express app factory. Startup retries are bounded and reconnect runs in
  // the background if RabbitMQ is momentarily unreachable.
  await Promise.all([albumEventsConsumer.start(), mediaEventsConsumer.start()]);
  if (albumEventsConsumer.isReady() && mediaEventsConsumer.isReady()) {
    logger.info('Target events consumers connected');
  } else {
    logger.warn('One or more target events consumers not ready yet; will keep reconnecting', {
      albumConsumerReady: albumEventsConsumer.isReady(),
      mediaConsumerReady: mediaEventsConsumer.isReady(),
    });
  }

  try {
    await connectEventPublisher();
  } catch (error) {
    logger.warn('Initial RabbitMQ publisher connection failed; outbox dispatcher will retry', {
      reason: error instanceof Error ? error.message : 'unknown',
    });
  }

  outboxDispatcher.start();

  const server = app.listen(config.PORT, () => {
    logger.info('Comment Service listening', {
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

    const httpClosed = new Promise<void>((resolve) => {
      server.close(() => resolve());
    });

    void runShutdown(
      {
        stopConsumers: async () => {
          await Promise.all([albumEventsConsumer.stop(), mediaEventsConsumer.stop()]);
        },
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

    // Force-exit deadline strictly exceeds outboxDispatcher.stop()
    // (OUTBOX_CONFIRM_TIMEOUT_MS + 5_000) so Redis/Prisma cleanup still has
    // headroom if in-flight broker confirms take their full timeout.
    const forceExitTimeoutMs = Math.max(20_000, config.OUTBOX_CONFIRM_TIMEOUT_MS + 10_000);
    setTimeout(() => process.exit(1), forceExitTimeoutMs).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((error: unknown) => {
  logger.error('Failed to start Comment Service', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

import './load-env';
import { app } from './app';
import { config } from './config';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { redis } from './lib/redis';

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

    server.close(() => {
      void (async () => {
        try {
          await redis.quit();
        } catch {
          redis.disconnect();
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
  logger.error('Failed to start User Service', {
    reason: error instanceof Error ? error.message : 'unknown',
  });
  process.exit(1);
});

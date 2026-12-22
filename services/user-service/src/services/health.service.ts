import { config } from '../config';
import { authEventsConsumer } from '../consumers/auth-events.consumer';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: 'up' | 'down';
    redis?: 'up' | 'down';
    rabbitmq: 'up' | 'down';
  };
}

/**
 * Readiness probe: verifies this service's PostgreSQL database, Redis when
 * rate limiting is enabled, and the RabbitMQ Auth event consumer state.
 * Returns only up/down flags — never connection strings or error details — so
 * the endpoint is safe to expose to orchestrators.
 */
export async function checkReadiness(): Promise<ReadinessReport> {
  const checks: ReadinessReport['checks'] = {
    database: 'down',
    rabbitmq: authEventsConsumer.isReady() ? 'up' : 'down',
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = 'up';
  } catch {
    checks.database = 'down';
  }

  let isRedisReady = true;
  if (config.RATE_LIMIT_ENABLED) {
    checks.redis = 'down';
    try {
      const pong = await redis.ping();
      if (pong === 'PONG') {
        checks.redis = 'up';
      }
    } catch {
      checks.redis = 'down';
    }
    isRedisReady = checks.redis === 'up';
  }

  return {
    ready:
      checks.database === 'up' &&
      isRedisReady &&
      checks.rabbitmq === 'up',
    checks,
  };
}

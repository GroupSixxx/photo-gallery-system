import { config } from '../config';
import { mediaEventsConsumer } from '../consumers/media-events.consumer';
import { prisma } from '../lib/prisma';
import { isEventPublisherReady } from '../lib/rabbitmq';
import { redis } from '../lib/redis';

export type DependencyState = 'up' | 'down';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: DependencyState;
    redis?: DependencyState;
    rabbitmqConsumer: DependencyState;
    rabbitmqPublisher: DependencyState;
  };
}

/**
 * Dependency probes used by readiness. Production callers use the defaults
 * bound to this service's PostgreSQL, Redis, media.deleted consumer and album
 * event publisher. Overrides exist only so tests can exercise failure paths
 * without breaking shared connections.
 */
export interface ReadinessDependencies {
  checkDatabase?: () => Promise<unknown>;
  checkRedis?: () => Promise<boolean>;
  isConsumerReady?: () => boolean;
  isPublisherReady?: () => boolean;
  rateLimitEnabled?: boolean;
}

/**
 * Readiness probe: verifies this service's PostgreSQL database, Redis when
 * rate limiting is enabled, the media.deleted RabbitMQ consumer, and the
 * album event publisher. Returns only safe up/down flags — never connection
 * strings, credentials, or error details. Media Service is intentionally not
 * checked because Album Service must remain able to serve owner APIs while
 * Media Service is unavailable.
 */
export async function checkReadiness(
  dependencies: ReadinessDependencies = {},
): Promise<ReadinessReport> {
  const checks: ReadinessReport['checks'] = {
    database: 'down',
    rabbitmqConsumer: (dependencies.isConsumerReady ?? (() => mediaEventsConsumer.isReady()))()
      ? 'up'
      : 'down',
    rabbitmqPublisher: (dependencies.isPublisherReady ?? isEventPublisherReady)()
      ? 'up'
      : 'down',
  };

  try {
    if (dependencies.checkDatabase) {
      await dependencies.checkDatabase();
    } else {
      await prisma.$queryRaw`SELECT 1`;
    }
    checks.database = 'up';
  } catch {
    checks.database = 'down';
  }

  const rateLimitEnabled = dependencies.rateLimitEnabled ?? config.RATE_LIMIT_ENABLED;
  let redisReady = true;
  if (rateLimitEnabled) {
    checks.redis = 'down';
    try {
      const redisUp = dependencies.checkRedis
        ? await dependencies.checkRedis()
        : (await redis.ping()) === 'PONG';
      if (redisUp) {
        checks.redis = 'up';
      }
    } catch {
      checks.redis = 'down';
    }
    redisReady = checks.redis === 'up';
  }

  return {
    ready:
      checks.database === 'up' &&
      redisReady &&
      checks.rabbitmqConsumer === 'up' &&
      checks.rabbitmqPublisher === 'up',
    checks,
  };
}

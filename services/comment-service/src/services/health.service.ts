import { config } from '../config';
import {
  albumEventsConsumer,
  mediaEventsConsumer,
} from '../consumers/target-events.consumer';
import { prisma } from '../lib/prisma';
import { isEventPublisherReady } from '../lib/rabbitmq';
import { redis } from '../lib/redis';

export type DependencyState = 'up' | 'down';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: DependencyState;
    redis?: DependencyState;
    rabbitmqAlbumConsumer: DependencyState;
    rabbitmqMediaConsumer: DependencyState;
    rabbitmqPublisher: DependencyState;
  };
}

export interface ReadinessDependencies {
  checkDatabase?: () => Promise<unknown>;
  checkRedis?: () => Promise<boolean>;
  isAlbumConsumerReady?: () => boolean;
  isMediaConsumerReady?: () => boolean;
  isPublisherReady?: () => boolean;
  rateLimitEnabled?: boolean;
}

/**
 * Readiness probe: verifies this service's PostgreSQL database, Redis when
 * rate limiting is enabled, both target-deletion RabbitMQ consumers, and the
 * comment event publisher. Returns only safe up/down flags.
 */
export async function checkReadiness(
  dependencies: ReadinessDependencies = {},
): Promise<ReadinessReport> {
  const checks: ReadinessReport['checks'] = {
    database: 'down',
    rabbitmqAlbumConsumer: (
      dependencies.isAlbumConsumerReady ?? (() => albumEventsConsumer.isReady())
    )()
      ? 'up'
      : 'down',
    rabbitmqMediaConsumer: (
      dependencies.isMediaConsumerReady ?? (() => mediaEventsConsumer.isReady())
    )()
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
      checks.rabbitmqAlbumConsumer === 'up' &&
      checks.rabbitmqMediaConsumer === 'up' &&
      checks.rabbitmqPublisher === 'up',
    checks,
  };
}

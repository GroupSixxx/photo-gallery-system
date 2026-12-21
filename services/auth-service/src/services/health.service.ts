import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { isEventPublisherReady } from '../lib/rabbitmq';

export interface ReadinessReport {
  ready: boolean;
  checks: {
    database: 'up' | 'down';
    redis: 'up' | 'down';
    rabbitmq: 'up' | 'down';
  };
}

/**
 * Readiness probe: verifies the dependencies the service needs to serve auth
 * requests. Returns only up/down flags — never connection strings or error
 * details — so the endpoint is safe to expose to orchestrators.
 */
export async function checkReadiness(): Promise<ReadinessReport> {
  const checks: ReadinessReport['checks'] = {
    database: 'down',
    redis: 'down',
    rabbitmq: 'down',
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.database = 'up';
  } catch {
    checks.database = 'down';
  }

  try {
    const pong = await redis.ping();
    if (pong === 'PONG') {
      checks.redis = 'up';
    }
  } catch {
    checks.redis = 'down';
  }

  // The event publisher connects asynchronously and is best-effort; readiness
  // still reports it so operators can see a degraded broker connection.
  if (isEventPublisherReady()) {
    checks.rabbitmq = 'up';
  }

  return {
    ready: checks.database === 'up' && checks.redis === 'up' && checks.rabbitmq === 'up',
    checks,
  };
}

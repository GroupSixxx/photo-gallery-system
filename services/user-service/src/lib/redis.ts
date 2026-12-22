import Redis from 'ioredis';
import { config } from '../config';
import { logger } from './logger';

/**
 * Redis client used for distributed rate limiting and readiness checks.
 *
 * `maxRetriesPerRequest` is kept low so a Redis outage surfaces quickly as an
 * error instead of hanging requests. Rate-limit middleware is configured to
 * fail closed on store errors (write/read endpoints must not become unlimited
 * when Redis is down).
 */
export const redis = new Redis({
  host: config.REDIS_HOST,
  port: config.REDIS_PORT,
  password: config.REDIS_PASSWORD,
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
});

// ioredis emits an 'error' event on connection problems; without a listener
// Node would treat it as an unhandled error and crash the process.
redis.on('error', (error: Error) => {
  logger.warn('Redis connection error', { reason: error.message });
});

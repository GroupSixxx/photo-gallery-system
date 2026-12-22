import Redis from 'ioredis';
import { config } from '../config';
import { logger } from './logger';

export const redis = new Redis({
  host: config.REDIS_HOST,
  port: config.REDIS_PORT,
  password: config.REDIS_PASSWORD,
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
  retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
});

redis.on('error', (error: Error) => {
  logger.warn('Redis connection error', { reason: error.message });
});

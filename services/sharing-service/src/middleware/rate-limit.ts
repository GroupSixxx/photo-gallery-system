import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { config } from '../config';
import { logger } from '../lib/logger';
import { redis } from '../lib/redis';
import { Errors } from '../utils/errors';

export interface RateLimiterOptions {
  name: string;
  max: number;
  windowMs?: number;
  enabled?: boolean;
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const limiter = rateLimit({
    windowMs: options.windowMs ?? config.RATE_LIMIT_WINDOW_MS,
    limit: options.max,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: false,
    store: new RedisStore({
      prefix: `${config.SHARING_SERVICE_REDIS_KEY_PREFIX}:rl:${options.name}:`,
      sendCommand: async (...args: string[]) => {
        try {
          return (await redis.call(args[0] as string, ...args.slice(1))) as unknown as
            | boolean
            | number
            | string
            | (boolean | number | string)[];
        } catch (error) {
          logger.error('Redis rate-limit store error; failing closed', {
            limiter: options.name,
            reason: error instanceof Error ? error.message : 'unknown',
          });
          throw Errors.serviceUnavailable('Rate limiting service is temporarily unavailable.');
        }
      },
    }),
    handler: (_req: Request, _res: Response, next: NextFunction) => {
      next(Errors.rateLimited());
    },
  });

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const enabled = options.enabled ?? config.RATE_LIMIT_ENABLED;
    if (!enabled) {
      next();
      return;
    }
    await limiter(req, res, next);
  };
}

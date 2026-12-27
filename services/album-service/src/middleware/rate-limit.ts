import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { config } from '../config';
import { redis } from '../lib/redis';
import { Errors } from '../utils/errors';

export interface RateLimiterOptions {
  /** Unique limiter name; becomes part of the Redis key namespace. */
  name: string;
  /** Maximum requests per window per client IP. */
  max: number;
  /** Window length in milliseconds; defaults to RATE_LIMIT_WINDOW_MS. */
  windowMs?: number;
  /** Override RATE_LIMIT_ENABLED (used by the rate-limit test suite). */
  enabled?: boolean;
}

/**
 * Build a Redis-backed fixed-window rate limiter keyed by client IP.
 *
 * Counters are shared across replicas through Redis so limits are enforced
 * consistently. `passOnStoreError: false` makes endpoints fail closed rather
 * than silently accepting unlimited requests if Redis is down.
 *
 * The `enabled` flag is resolved per request when not explicitly pinned, so
 * the production app can still be built once while tests toggle the setting
 * without reloading modules.
 */
export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const limiter = rateLimit({
    windowMs: options.windowMs ?? config.RATE_LIMIT_WINDOW_MS,
    limit: options.max,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: false,
    store: new RedisStore({
      prefix: `${config.ALBUM_SERVICE_REDIS_KEY_PREFIX}:rl:${options.name}:`,
      sendCommand: (...args: string[]) =>
        redis.call(args[0] as string, ...args.slice(1)) as unknown as Promise<
          boolean | number | string | (boolean | number | string)[]
        >,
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

import { describe, expect, it } from 'vitest';
import { checkReadiness } from '../../src/services/health.service';

describe('Readiness service dependency probing', () => {
  it('is ready only when database, consumer and publisher are up; Redis is checked only when enabled', async () => {
    const ready = await checkReadiness({
      checkDatabase: async () => undefined,
      isConsumerReady: () => true,
      isPublisherReady: () => true,
      rateLimitEnabled: false,
    });
    expect(ready).toEqual({
      ready: true,
      checks: {
        database: 'up',
        rabbitmqConsumer: 'up',
        rabbitmqPublisher: 'up',
      },
    });

    const withRedis = await checkReadiness({
      checkDatabase: async () => undefined,
      checkRedis: async () => true,
      isConsumerReady: () => true,
      isPublisherReady: () => true,
      rateLimitEnabled: true,
    });
    expect(withRedis.ready).toBe(true);
    expect(withRedis.checks.redis).toBe('up');
  });

  it('reports down flags without throwing when any probe fails', async () => {
    const report = await checkReadiness({
      checkDatabase: async () => {
        throw new Error('database unavailable');
      },
      checkRedis: async () => false,
      isConsumerReady: () => false,
      isPublisherReady: () => false,
      rateLimitEnabled: true,
    });

    expect(report).toEqual({
      ready: false,
      checks: {
        database: 'down',
        redis: 'down',
        rabbitmqConsumer: 'down',
        rabbitmqPublisher: 'down',
      },
    });

    const redisError = await checkReadiness({
      checkDatabase: async () => undefined,
      checkRedis: async () => {
        throw new Error('redis unavailable');
      },
      isConsumerReady: () => true,
      isPublisherReady: () => true,
      rateLimitEnabled: true,
    });
    expect(redisError.ready).toBe(false);
    expect(redisError.checks.redis).toBe('down');
  });
});

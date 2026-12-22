import { describe, expect, it } from 'vitest';
import { checkReadiness } from '../../src/services/health.service';

describe('Health readiness check', () => {
  it('returns ready=true when PostgreSQL, Redis, and all RabbitMQ roles are up', async () => {
    const report = await checkReadiness({
      checkDatabase: async () => 1,
      checkRedis: async () => true,
      isAlbumConsumerReady: () => true,
      isMediaConsumerReady: () => true,
      isPublisherReady: () => true,
      rateLimitEnabled: true,
    });

    expect(report).toEqual({
      ready: true,
      checks: {
        database: 'up',
        redis: 'up',
        rabbitmqAlbumConsumer: 'up',
        rabbitmqMediaConsumer: 'up',
        rabbitmqPublisher: 'up',
      },
    });
  });

  it('returns ready=false when any dependency is down and omits redis if rate limiting disabled', async () => {
    const report = await checkReadiness({
      checkDatabase: async () => {
        throw new Error('pg down');
      },
      isAlbumConsumerReady: () => true,
      isMediaConsumerReady: () => false,
      isPublisherReady: () => true,
      rateLimitEnabled: false,
    });

    expect(report.ready).toBe(false);
    expect(report.checks).toEqual({
      database: 'down',
      rabbitmqAlbumConsumer: 'up',
      rabbitmqMediaConsumer: 'down',
      rabbitmqPublisher: 'up',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { checkReadiness } from '../../src/services/health.service';

describe('Health readiness probe', () => {
  it('reports ready when PostgreSQL, Redis, consumers, and publisher are up', async () => {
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

  it('reports not ready when any critical dependency is down', async () => {
    const report = await checkReadiness({
      checkDatabase: async () => {
        throw new Error('db down');
      },
      isAlbumConsumerReady: () => true,
      isMediaConsumerReady: () => false,
      isPublisherReady: () => true,
      rateLimitEnabled: false,
    });

    expect(report).toEqual({
      ready: false,
      checks: {
        database: 'down',
        rabbitmqAlbumConsumer: 'up',
        rabbitmqMediaConsumer: 'down',
        rabbitmqPublisher: 'up',
      },
    });
  });
});

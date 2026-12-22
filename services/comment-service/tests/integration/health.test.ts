import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { config } from '../../src/config';
import { TargetEventsConsumer } from '../../src/consumers/target-events.consumer';
import { prisma } from '../../src/lib/prisma';
import { closeEventPublisher, connectEventPublisher, isEventPublisherReady } from '../../src/lib/rabbitmq';
import { redis } from '../../src/lib/redis';
import { checkReadiness } from '../../src/services/health.service';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { cleanupConsumerQueues } from '../helpers/rabbitmq';

describe('Health and readiness endpoints (integration)', () => {
  useIntegrationLifecycle();

  const cleanupTasks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanupTasks.length > 0) {
      await cleanupTasks.pop()?.();
    }
    await closeEventPublisher();
  });

  it('GET /health returns 200 without depending on external services', async () => {
    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('comment-service');
  });

  it('checkReadiness reports ready against real PostgreSQL, Redis, RabbitMQ consumers, and publisher', async () => {
    const suffix = randomUUID().slice(0, 8);
    const albumExchange = `album.events.test.${suffix}`;
    const albumQueue = `q.comment-service.album-events.health.${suffix}`;
    const mediaExchange = `media.events.test.${suffix}`;
    const mediaQueue = `q.comment-service.media-events.health.${suffix}`;

    cleanupTasks.push(() => cleanupConsumerQueues(config.RABBITMQ_URL, albumExchange, albumQueue, 1));
    cleanupTasks.push(() => cleanupConsumerQueues(config.RABBITMQ_URL, mediaExchange, mediaQueue, 1));

    const albumConsumer = new TargetEventsConsumer({
      targetType: 'ALBUM',
      exchange: albumExchange,
      queue: albumQueue,
      bindingKey: 'album.deleted',
      maxRetries: 1,
    });
    const mediaConsumer = new TargetEventsConsumer({
      targetType: 'MEDIA',
      exchange: mediaExchange,
      queue: mediaQueue,
      bindingKey: 'media.deleted',
      maxRetries: 1,
    });
    cleanupTasks.push(() => albumConsumer.stop());
    cleanupTasks.push(() => mediaConsumer.stop());

    await Promise.all([albumConsumer.start(), mediaConsumer.start(), connectEventPublisher()]);

    const report = await checkReadiness({
      checkDatabase: () => prisma.$queryRaw`SELECT 1`,
      checkRedis: async () => (await redis.ping()) === 'PONG',
      isAlbumConsumerReady: () => albumConsumer.isReady(),
      isMediaConsumerReady: () => mediaConsumer.isReady(),
      isPublisherReady: () => isEventPublisherReady(),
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

  it('GET /health/ready returns 503 when RabbitMQ publisher/consumers are not connected', async () => {
    const app = createApp();
    const res = await request(app).get('/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('not_ready');
    expect(res.body.checks.database).toBe('up');
  });
});

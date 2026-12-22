import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { app, createApp } from '../../src/app';
import { config } from '../../src/config';
import {
  MediaEventsConsumer,
} from '../../src/consumers/media-events.consumer';
import {
  closeEventPublisher,
  connectEventPublisher,
  isEventPublisherReady,
} from '../../src/lib/rabbitmq';
import { checkReadiness } from '../../src/services/health.service';
import { getDlqName } from '../../src/utils/retry';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  closeTestRabbit,
  connectTestRabbit,
  deleteRabbitResources,
  uniqueRabbitName,
  type TestAmqpChannel,
  type TestAmqpConnection,
} from '../helpers/rabbitmq';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe('Album health and readiness endpoints (integration)', () => {
  useIntegrationLifecycle();

  it('liveness succeeds without checking dependencies and exposes no secrets', async () => {
    const response = await request(createApp()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ok',
      service: 'album-service',
      version: '0.1.0',
    });
    expect(typeof response.body.uptimeSeconds).toBe('number');
    expect(typeof response.body.timestamp).toBe('string');
    expect(JSON.stringify(response.body)).not.toMatch(/password|secret|redis|postgres|amqp/i);
  });

  it('readiness returns 503 with safe up/down flags when dependencies are unavailable', async () => {
    const previous = config.RATE_LIMIT_ENABLED;
    config.RATE_LIMIT_ENABLED = false;
    try {
      const response = await request(app).get('/health/ready');

      expect(response.status).toBe(503);
      expect(response.body).toMatchObject({
        status: 'not_ready',
        service: 'album-service',
        checks: {
          database: 'up',
          rabbitmqConsumer: 'down',
          rabbitmqPublisher: 'down',
        },
      });
      expect(response.body.checks).not.toHaveProperty('redis');
      expect(response.body.checks).not.toHaveProperty('mediaService');
      expect(JSON.stringify(response.body)).not.toMatch(
        /password|secret|postgresql|amqp:\/\//i,
      );
    } finally {
      config.RATE_LIMIT_ENABLED = previous;
    }
  });

  it('checkReadiness reports ready against real PostgreSQL, Redis and isolated RabbitMQ consumer/publisher', async () => {
    const previousExchange = config.RABBITMQ_EXCHANGE;
    const exchange = uniqueRabbitName('media.events');
    const queue = uniqueRabbitName('q.album-service.media-events');
    const dlq = getDlqName(queue);
    let rabbitConnection: TestAmqpConnection | null = null;
    let rabbitChannel: TestAmqpChannel | null = null;
    const consumer = new MediaEventsConsumer({
      exchange,
      queue,
      bindingKey: 'media.deleted',
      maxRetries: 0,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
      stopTimeoutMs: 2_000,
      log: silentLog,
    });

    try {
      config.RABBITMQ_EXCHANGE = exchange;
      await consumer.start();
      expect(consumer.isReady()).toBe(true);
      await connectEventPublisher();
      expect(isEventPublisherReady()).toBe(true);

      const report = await checkReadiness({
        isConsumerReady: () => consumer.isReady(),
        rateLimitEnabled: true,
      });

      expect(report).toEqual({
        ready: true,
        checks: {
          database: 'up',
          redis: 'up',
          rabbitmqConsumer: 'up',
          rabbitmqPublisher: 'up',
        },
      });
    } finally {
      await consumer.stop();
      await closeEventPublisher();
      config.RABBITMQ_EXCHANGE = previousExchange;

      const rabbit = await connectTestRabbit();
      rabbitConnection = rabbit.connection;
      rabbitChannel = rabbit.channel;
      await deleteRabbitResources(rabbitChannel, { exchange, queues: [queue, dlq] });
      await closeTestRabbit(rabbitConnection, rabbitChannel);
    }
  });
});

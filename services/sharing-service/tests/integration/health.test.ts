import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

useIntegrationLifecycle();

describe('Health endpoints integration', () => {
  const app = createApp();

  it('returns 200 on GET /health and safe status flags on GET /health/ready', async () => {
    const liveness = await request(app).get('/health').expect(200);
    expect(liveness.body).toMatchObject({
      status: 'ok',
      service: 'sharing-service',
    });

    // In isolated app factory tests, RabbitMQ consumers/publisher are not started
    // so readiness cleanly reports 503 with safe dependency flags (no connection strings).
    const readiness = await request(app).get('/health/ready').expect(503);
    expect(readiness.body.status).toBe('not_ready');
    expect(readiness.body.checks).toEqual({
      database: 'up',
      rabbitmqAlbumConsumer: 'down',
      rabbitmqMediaConsumer: 'down',
      rabbitmqPublisher: 'down',
    });
  });
});

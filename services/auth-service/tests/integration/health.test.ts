import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { closeEventPublisher, connectEventPublisher } from '../../src/lib/rabbitmq';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('health endpoints (integration)', () => {
  useIntegrationLifecycle();

  it('GET /health reports liveness without exposing configuration', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ status: 'ok', service: 'auth-service' });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toMatch(/postgres(ql)?:\/\//i);
    expect(serialized).not.toMatch(/amqp/i);
    expect(serialized).not.toMatch(/password|secret/i);
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('GET /health/ready returns 200 when PostgreSQL, Redis and RabbitMQ are reachable', async () => {
    const response = await request(app).get('/health/ready');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ready',
      service: 'auth-service',
      checks: { database: 'up', redis: 'up', rabbitmq: 'up' },
    });
  });

  it('GET /health/ready returns 503 when a dependency is unavailable', async () => {
    await closeEventPublisher();

    const response = await request(app).get('/health/ready');
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({
      status: 'not_ready',
      checks: { database: 'up', redis: 'up', rabbitmq: 'down' },
    });

    // Restore the publisher and verify readiness recovers.
    await connectEventPublisher();
    const recovered = await request(app).get('/health/ready');
    expect(recovered.status).toBe(200);
  });

  it('returns a JSON 404 for unknown routes without stack traces', async () => {
    const response = await request(app).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(JSON.stringify(response.body)).not.toMatch(/stack|at Object\./);
  });
});

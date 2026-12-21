import * as amqp from 'amqplib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import {
  closeEventPublisher,
  connectEventPublisher,
  type DomainEventEnvelope,
} from '../../src/lib/rabbitmq';
import {
  DEFAULT_TEST_EMAIL,
  DEFAULT_TEST_PASSWORD,
  registerAndVerify,
} from '../helpers/auth';
import {
  clearTestRedisKeys,
  closeTestConnections,
  resetAuthTestDatabase,
} from '../helpers/database';
import { clearMailpit, extractTokenFromEmail, waitForEmailTo } from '../helpers/mailpit';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

/**
 * Consumes from the real RabbitMQ broker on a temporary queue bound to the
 * test exchange, so these tests verify the actual publish path (exchange
 * assertion, envelope, routing key, persistence flags).
 */
describe('RabbitMQ domain events (integration)', () => {
  const events: DomainEventEnvelope<Record<string, unknown>>[] = [];
  let consumerConnection: AmqpConnection | null = null;
  let consumerChannel: AmqpChannel | null = null;

  beforeAll(async () => {
    await connectEventPublisher();
    consumerConnection = await amqp.connect(config.RABBITMQ_URL);
    consumerChannel = await consumerConnection.createChannel();
    await consumerChannel.assertExchange(config.RABBITMQ_EXCHANGE, 'topic', { durable: true });
    const queue = await consumerChannel.assertQueue('', { exclusive: true, autoDelete: true });
    await consumerChannel.bindQueue(queue.queue, config.RABBITMQ_EXCHANGE, '#');
    await consumerChannel.consume(
      queue.queue,
      (message) => {
        if (!message) {
          return;
        }
        try {
          events.push(JSON.parse(message.content.toString()) as DomainEventEnvelope<Record<string, unknown>>);
        } finally {
          consumerChannel?.ack(message);
        }
      },
      { noAck: false },
    );
  });

  beforeEach(async () => {
    events.length = 0;
    await resetAuthTestDatabase();
    await clearTestRedisKeys();
    await clearMailpit();
  });

  afterAll(async () => {
    if (consumerChannel) {
      await consumerChannel.close();
    }
    if (consumerConnection) {
      await consumerConnection.close();
    }
    await closeEventPublisher();
    await closeTestConnections();
  });

  async function waitForEvent(
    eventType: string,
    userId: string,
    timeoutMs = 5_000,
  ): Promise<DomainEventEnvelope<Record<string, unknown>>> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = events.find(
        (event) => event.eventType === eventType && event.data.userId === userId,
      );
      if (match) {
        return match;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for event ${eventType} for user ${userId}`);
  }

  it('publishes auth.user.registered and auth.user.email_verified without secret fields', async () => {
    const register = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
    expect(register.status).toBe(201);
    const userId = register.body.user.id as string;

    const registered = await waitForEvent('auth.user.registered', userId);
    expect(registered).toMatchObject({
      eventType: 'auth.user.registered',
      service: 'auth-service',
      version: 1,
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(typeof registered.eventId).toBe('string');
    expect(Number.isNaN(Date.parse(registered.occurredAt))).toBe(false);
    const serialized = JSON.stringify(registered);
    expect(serialized).not.toContain(DEFAULT_TEST_PASSWORD);
    expect(serialized).not.toMatch(/passwordHash|tokenHash|verificationToken/i);

    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));
    const verify = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(verify.status).toBe(200);

    const verified = await waitForEvent('auth.user.email_verified', userId);
    expect(verified).toMatchObject({
      eventType: 'auth.user.email_verified',
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
  });

  it('publishes auth.user.password_reset after a successful reset', async () => {
    const { userId } = await registerAndVerify(app);

    await request(app)
      .post('/api/v1/auth/forgot-password')
      .send({ email: DEFAULT_TEST_EMAIL });
    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));

    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ token, newPassword: 'AnotherStrongPassword1' });
    expect(reset.status).toBe(200);

    const event = await waitForEvent('auth.user.password_reset', userId);
    expect(event).toMatchObject({
      eventType: 'auth.user.password_reset',
      service: 'auth-service',
      version: 1,
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(JSON.stringify(event)).not.toMatch(/passwordHash|tokenHash|newPassword/i);
  });
});

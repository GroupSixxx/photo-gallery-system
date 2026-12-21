import * as amqp from 'amqplib';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app';
import { config } from '../../src/config';
import { prisma } from '../../src/lib/prisma';
import {
  closeEventPublisher,
  connectEventPublisher,
  type DomainEventEnvelope,
} from '../../src/lib/rabbitmq';
import { emailService } from '../../src/services/email.service';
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
import { startTestOutboxDispatcher, stopTestOutboxDispatcher } from '../helpers/outbox';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

interface CapturedMessage {
  envelope: DomainEventEnvelope<Record<string, unknown>>;
  properties: amqp.MessageProperties;
  fields: amqp.MessageFields;
}

/**
 * Consumes from the real RabbitMQ broker on a temporary queue bound to the
 * test exchange, so these tests verify the actual outbox -> dispatcher ->
 * confirm-channel publish path (exchange, envelope, routing key, AMQP
 * properties, outbox state).
 */
describe('RabbitMQ domain events (integration)', () => {
  const messages: CapturedMessage[] = [];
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
          messages.push({
            envelope: JSON.parse(message.content.toString()) as DomainEventEnvelope<
              Record<string, unknown>
            >,
            properties: message.properties,
            fields: message.fields,
          });
        } finally {
          consumerChannel?.ack(message);
        }
      },
      { noAck: false },
    );
  });

  beforeEach(async () => {
    await stopTestOutboxDispatcher();
    messages.length = 0;
    await resetAuthTestDatabase();
    await clearTestRedisKeys();
    await clearMailpit();
    startTestOutboxDispatcher();
  });

  afterEach(async () => {
    await stopTestOutboxDispatcher();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await stopTestOutboxDispatcher();
    if (consumerChannel) {
      await consumerChannel.close();
    }
    if (consumerConnection) {
      await consumerConnection.close();
    }
    await closeEventPublisher();
    await closeTestConnections();
  });

  async function waitForMessage(
    eventType: string,
    userId: string,
    timeoutMs = 5_000,
  ): Promise<CapturedMessage> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = messages.find(
        (message) =>
          message.envelope.eventType === eventType &&
          message.envelope.data.userId === userId,
      );
      if (match) {
        return match;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for event ${eventType} for user ${userId}`);
  }

  async function waitForOutboxStatus(
    eventId: string,
    status: 'PENDING' | 'PROCESSING' | 'PUBLISHED' | 'FAILED',
    timeoutMs = 5_000,
  ) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = await prisma.authOutboxEvent.findUnique({ where: { eventId } });
      if (row?.status === status) {
        return row;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for outbox row ${eventId} to become ${status}`);
  }

  it('publishes auth.user.registered and auth.user.email_verified without secret fields', async () => {
    const register = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
    expect(register.status).toBe(201);
    const userId = register.body.user.id as string;

    const registeredMessage = await waitForMessage('auth.user.registered', userId);
    const registered = registeredMessage.envelope;
    expect(registered).toMatchObject({
      eventType: 'auth.user.registered',
      service: 'auth-service',
      version: 1,
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(typeof registered.eventId).toBe('string');
    expect(Number.isNaN(Date.parse(registered.occurredAt))).toBe(false);
    expect(Number.isNaN(Date.parse(String(registered.data.registeredAt)))).toBe(false);

    // AMQP properties from the original publisher contract are preserved.
    expect(registeredMessage.properties).toMatchObject({
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      messageId: registered.eventId,
      type: 'auth.user.registered',
      appId: 'auth-service',
      deliveryMode: 2,
    });
    expect(registeredMessage.fields.routingKey).toBe('auth.user.registered');

    const outboxRow = await waitForOutboxStatus(registered.eventId, 'PUBLISHED');
    expect(outboxRow).toMatchObject({
      eventType: 'auth.user.registered',
      status: 'PUBLISHED',
      attemptCount: 0,
      lockedBy: null,
      lockToken: null,
      lockedUntil: null,
      lastError: null,
    });
    expect(outboxRow.publishedAt).toBeInstanceOf(Date);

    const serialized = JSON.stringify(registered);
    expect(serialized).not.toContain(DEFAULT_TEST_PASSWORD);
    expect(serialized).not.toMatch(/passwordHash|tokenHash|verificationToken/i);

    const token = extractTokenFromEmail(await waitForEmailTo(DEFAULT_TEST_EMAIL));
    const verify = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(verify.status).toBe(200);

    const verified = (await waitForMessage('auth.user.email_verified', userId)).envelope;
    expect(verified).toMatchObject({
      eventType: 'auth.user.email_verified',
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(verified.eventId).not.toBe(registered.eventId);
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

    const message = await waitForMessage('auth.user.password_reset', userId);
    expect(message.envelope).toMatchObject({
      eventType: 'auth.user.password_reset',
      service: 'auth-service',
      version: 1,
      data: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(JSON.stringify(message.envelope)).not.toMatch(/passwordHash|tokenHash|newPassword/i);
    expect(message.properties.messageId).toBe(message.envelope.eventId);
    expect(message.fields.routingKey).toBe('auth.user.password_reset');
  });

  it('keeps outbox rows pending while RabbitMQ is unavailable and publishes after reconnect', async () => {
    await stopTestOutboxDispatcher();
    await closeEventPublisher();

    const register = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
    expect(register.status).toBe(201);
    const userId = register.body.user.id as string;

    const pending = await prisma.authOutboxEvent.findFirstOrThrow({
      where: { eventType: 'auth.user.registered' },
    });
    expect(pending).toMatchObject({
      status: 'PENDING',
      attemptCount: 0,
      payload: { userId, email: DEFAULT_TEST_EMAIL },
    });
    expect(messages.some((message) => message.envelope.eventType === 'auth.user.registered')).toBe(
      false,
    );

    await connectEventPublisher();
    startTestOutboxDispatcher();

    const published = await waitForMessage('auth.user.registered', userId);
    expect(published.envelope.eventId).toBe(pending.eventId);
    expect(published.envelope.occurredAt).toBe(pending.occurredAt.toISOString());
    expect(published.envelope.data.registeredAt).toBe(pending.occurredAt.toISOString());
    expect(await waitForOutboxStatus(pending.eventId, 'PUBLISHED')).toMatchObject({
      status: 'PUBLISHED',
    });
  });

  it('preserves API 503 EMAIL_DELIVERY_FAILED while committing account and outbox event', async () => {
    vi.spyOn(emailService, 'sendVerificationEmail').mockRejectedValueOnce(new Error('SMTP down'));

    const response = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: DEFAULT_TEST_EMAIL, password: DEFAULT_TEST_PASSWORD });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('EMAIL_DELIVERY_FAILED');

    const user = await prisma.user.findUniqueOrThrow({ where: { email: DEFAULT_TEST_EMAIL } });
    expect(user.emailVerified).toBe(false);

    const message = await waitForMessage('auth.user.registered', user.id);
    expect(message.envelope.data.email).toBe(DEFAULT_TEST_EMAIL);
    const row = await prisma.authOutboxEvent.findUniqueOrThrow({
      where: { eventId: message.envelope.eventId },
    });
    expect(row.status).toBe('PUBLISHED');
    expect(row.payload).toMatchObject({ userId: user.id, email: DEFAULT_TEST_EMAIL });
  });

  it('marks invalid stored envelopes FAILED immediately without publishing', async () => {
    const eventId = '00000000-0000-4000-8000-000000000001';
    const occurredAt = new Date('2026-12-21T12:00:00.000Z');
    await prisma.authOutboxEvent.create({
      data: {
        eventId,
        eventType: 'auth.user.account_status_changed',
        eventVersion: 1,
        occurredAt,
        payload: { userId: 'u', email: 'x@example.com' },
        status: 'PENDING',
        nextAttemptAt: new Date(Date.now() - 1_000),
      },
    });

    const row = await waitForOutboxStatus(eventId, 'FAILED');
    expect(row.attemptCount).toBe(1);
    expect(row.lastError).toMatch(/INVALID_EVENT_TYPE|Unsupported or reserved/);
    expect(row.lockToken).toBeNull();
    expect(
      messages.some(
        (message) => message.envelope.eventType === 'auth.user.account_status_changed',
      ),
    ).toBe(false);
  });
});

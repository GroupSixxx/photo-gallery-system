import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import {
  AuthEventsConsumer,
  type AuthEventsConsumerOptions,
} from '../../src/consumers/auth-events.consumer';
import { prisma } from '../../src/lib/prisma';
import {
  authEventsService,
  type AuthEventsService,
} from '../../src/services/auth-events.service';
import {
  eventBody,
  makeEnvelope,
  makeRegistrationEvent,
  TEST_EVENT_USER_ID,
} from '../helpers/auth-events';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

type BrokerConnection = Awaited<ReturnType<typeof amqp.connect>>;
type BrokerChannel = Awaited<ReturnType<BrokerConnection['createChannel']>>;
type BrokerMessage = amqp.GetMessage;

async function pollUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) {
      return;
    }
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for RabbitMQ integration condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function readMessage(channel: BrokerChannel, queue: string): Promise<BrokerMessage> {
  const message = await channel.get(queue, { noAck: true });
  if (message === false) {
    throw new Error(`Expected a message in queue ${queue}`);
  }
  return message;
}

describe('Auth event RabbitMQ consumer (integration)', () => {
  useIntegrationLifecycle();

  let exchange: string;
  let queue: string;
  let adminConnection: BrokerConnection;
  let adminChannel: BrokerChannel;
  const consumers: AuthEventsConsumer[] = [];

  beforeEach(async () => {
    const suffix = randomUUID().replace(/-/g, '');
    exchange = `test.auth.events.${suffix}`;
    queue = `q.user-service.auth-events.test.${suffix}`;
    adminConnection = await amqp.connect(config.RABBITMQ_URL, { timeout: 5_000 });
    adminConnection.on('error', () => {
      // Closed during cleanup.
    });
    adminChannel = await adminConnection.createChannel();
    adminChannel.on('error', () => {
      // A delete/check of a missing queue closes only this test channel.
    });
  });

  afterEach(async () => {
    for (const consumer of consumers.splice(0)) {
      try {
        await consumer.stop(2_000);
      } catch {
        // Best-effort cleanup; assertions already completed.
      }
    }

    const deleteQueue = async (name: string): Promise<void> => {
      try {
        await adminChannel.deleteQueue(name);
      } catch {
        try {
          adminChannel = await adminConnection.createChannel();
          adminChannel.on('error', () => {
            // Missing queues are expected during cleanup.
          });
        } catch {
          // Connection already gone.
        }
      }
    };

    for (const name of [
      queue,
      `${queue}.dlq`,
      ...Array.from({ length: 5 }, (_, index) => `${queue}.retry.${index + 1}`),
    ]) {
      await deleteQueue(name);
    }
    try {
      await adminChannel.deleteExchange(exchange);
    } catch {
      // Exchange may not have been declared if startup failed.
    }
    try {
      await adminChannel.close();
    } catch {
      // Channel already closed.
    }
    try {
      await adminConnection.close();
    } catch {
      // Connection already closed.
    }
    vi.restoreAllMocks();
  });

  function createConsumer(overrides: Partial<AuthEventsConsumerOptions> = {}): AuthEventsConsumer {
    const consumer = new AuthEventsConsumer({
      exchange,
      queue,
      bindingKey: 'auth.user.#',
      prefetch: 5,
      maxRetries: 2,
      retryBaseMs: 1_000,
      retryMaxMs: 1_000,
      service: authEventsService,
      log: silentLog,
      startupMaxAttempts: 1,
      reconnectBaseMs: 50,
      reconnectMaxMs: 100,
      confirmTimeoutMs: 2_000,
      stopTimeoutMs: 2_000,
      ...overrides,
    });
    consumers.push(consumer);
    return consumer;
  }

  function publish(
    routingKey: string,
    body: Buffer,
    options: amqp.Options.Publish = {},
  ): void {
    adminChannel.publish(exchange, routingKey, body, {
      persistent: true,
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      ...options,
    });
  }

  it('declares durable topology, consumes with manual ack and applies a registration event', async () => {
    const consumer = createConsumer();
    expect(consumer.isReady()).toBe(false);

    await consumer.start();
    expect(consumer.isReady()).toBe(true);

    expect(await adminChannel.checkQueue(queue)).toMatchObject({
      queue,
      consumerCount: 1,
    });
    expect((await adminChannel.checkQueue(`${queue}.dlq`)).queue).toBe(`${queue}.dlq`);
    expect((await adminChannel.checkQueue(`${queue}.retry.1`)).queue).toBe(
      `${queue}.retry.1`,
    );
    expect((await adminChannel.checkQueue(`${queue}.retry.2`)).queue).toBe(
      `${queue}.retry.2`,
    );

    const event = makeRegistrationEvent();
    publish('auth.user.registered', eventBody(event), { messageId: 'registration-1' });

    await pollUntil(async () => {
      const projection = await prisma.authUserProjection.findUnique({
        where: { userId: TEST_EVENT_USER_ID },
      });
      return projection?.email === 'alice@example.com';
    });

    expect(await prisma.processedAuthEvent.count()).toBe(1);
    expect(await prisma.profile.count()).toBe(0);
    expect(await prisma.userPreference.count()).toBe(0);
    await pollUntil(async () => (await adminChannel.checkQueue(queue)).messageCount === 0);
    expect(await adminChannel.get(`${queue}.dlq`, { noAck: true })).toBe(false);

    await consumer.stop(2_000);
    expect(consumer.isReady()).toBe(false);
    expect(await adminChannel.checkQueue(queue)).toMatchObject({
      consumerCount: 0,
      messageCount: 0,
    });
  });

  it('routes malformed JSON/events to the DLQ and acknowledges valid unsupported events', async () => {
    const consumer = createConsumer();
    await consumer.start();

    publish('auth.user.registered', Buffer.from('{bad json', 'utf8'), {
      messageId: 'bad-json',
      headers: { 'x-origin': 'integration-test' },
    });
    const malformedEvent = makeRegistrationEvent({
      data: { userId: TEST_EVENT_USER_ID, email: 'alice@example.com' },
    });
    publish('auth.user.registered', eventBody(malformedEvent), {
      messageId: 'bad-event',
    });
    const unsupported = makeEnvelope('auth.user.password_reset', {
      userId: TEST_EVENT_USER_ID,
      email: 'alice@example.com',
      resetAt: '2026-12-21T12:20:00.000Z',
    });
    publish('auth.user.password_reset', eventBody(unsupported), {
      messageId: 'unsupported',
    });

    await pollUntil(
      async () => (await adminChannel.checkQueue(`${queue}.dlq`)).messageCount >= 2,
    );
    const deadLetters: BrokerMessage[] = [];
    for (let index = 0; index < 2; index += 1) {
      deadLetters.push(await readMessage(adminChannel, `${queue}.dlq`));
    }
    const reasonCodes = deadLetters.map(
      (message) => message.properties.headers?.['x-dlq-reason-code'],
    );
    expect(reasonCodes.sort()).toEqual(['INVALID_EVENT', 'INVALID_JSON']);
    const invalidJson = deadLetters.find(
      (message) => message.properties.headers?.['x-dlq-reason-code'] === 'INVALID_JSON',
    );
    expect(invalidJson?.content.toString('utf8')).toBe('{bad json');
    expect(invalidJson?.properties.headers?.['x-origin']).toBe('integration-test');
    expect(invalidJson?.properties.messageId).toBe('bad-json');
    expect(deadLetters.every((message) => message.properties.deliveryMode === 2)).toBe(
      true,
    );

    await pollUntil(
      async () => (await adminChannel.checkQueue(queue)).messageCount === 0,
    );
    expect(await prisma.processedAuthEvent.count()).toBe(0);
    expect(await prisma.authUserProjection.count()).toBe(0);
    expect(consumer.isReady()).toBe(true);

    await consumer.stop(2_000);
    // Stopping closes the channel: if any delivery remained unacknowledged it
    // would be requeued here, and the valid unsupported event must not have
    // been routed to the DLQ (the two dead letters were consumed above).
    expect(await adminChannel.checkQueue(queue)).toMatchObject({
      consumerCount: 0,
      messageCount: 0,
    });
    expect((await adminChannel.checkQueue(`${queue}.dlq`)).messageCount).toBe(0);
  });

  it('publishes with confirm to a retry queue, acknowledges the original and processes the redelivery', async () => {
    const retryCounts: number[] = [];
    const service: Pick<AuthEventsService, 'ingestEvent'> = {
      async ingestEvent(_body, retryCount) {
        retryCounts.push(retryCount);
        if (retryCount === 0) {
          return { action: 'retry', reasonCode: 'TRANSIENT_FAILURE' };
        }
        return { action: 'ack', status: 'applied' };
      },
    };
    const consumer = createConsumer({
      service,
      maxRetries: 2,
      retryBaseMs: 1_000,
      retryMaxMs: 1_000,
    });
    await consumer.start();

    const body = eventBody(makeRegistrationEvent());
    publish('auth.user.registered', body, { messageId: 'retry-message' });

    await pollUntil(async () => {
      const status = await adminChannel.checkQueue(`${queue}.retry.1`);
      return status.messageCount === 1;
    });
    // Original delivery was acknowledged only after confirm; it is not left
    // behind in the main queue while the retry copy waits in `.retry.1`.
    expect((await adminChannel.checkQueue(queue)).messageCount).toBe(0);

    await pollUntil(() => retryCounts.length === 2, 5_000);
    expect(retryCounts).toEqual([0, 1]);
    await pollUntil(async () => (await adminChannel.checkQueue(queue)).messageCount === 0);

    await consumer.stop(2_000);
    expect((await adminChannel.checkQueue(queue)).messageCount).toBe(0);
    expect((await adminChannel.checkQueue(`${queue}.retry.1`)).messageCount).toBe(0);
    expect((await adminChannel.checkQueue(`${queue}.dlq`)).messageCount).toBe(0);
    expect(retryCounts).toEqual([0, 1]);
  });

  it('moves a message to the DLQ after retries are exhausted with retry metadata', async () => {
    const retryCounts: number[] = [];
    const service: Pick<AuthEventsService, 'ingestEvent'> = {
      async ingestEvent(_body, retryCount) {
        retryCounts.push(retryCount);
        return { action: 'retry', reasonCode: 'PERSISTENT_FAILURE' };
      },
    };
    const consumer = createConsumer({
      service,
      maxRetries: 1,
      retryBaseMs: 100,
      retryMaxMs: 100,
    });
    await consumer.start();

    const body = eventBody(makeRegistrationEvent());
    publish('auth.user.registered', body, {
      messageId: 'exhausted-message',
      headers: { 'x-retry-count': 0 },
    });

    await pollUntil(
      async () => (await adminChannel.checkQueue(`${queue}.dlq`)).messageCount === 1,
      5_000,
    );
    await pollUntil(() => retryCounts.length === 2);
    expect(retryCounts).toEqual([0, 1]);

    const deadLetter = await readMessage(adminChannel, `${queue}.dlq`);
    expect(deadLetter.content.equals(body)).toBe(true);
    expect(deadLetter.properties.messageId).toBe('exhausted-message');
    expect(deadLetter.properties.deliveryMode).toBe(2);
    expect(deadLetter.properties.headers).toMatchObject({
      'x-retry-count': 1,
      'x-last-error-code': 'PERSISTENT_FAILURE',
      'x-dlq-reason-code': 'PERSISTENT_FAILURE',
    });
    expect(typeof deadLetter.properties.headers?.['x-dlq-at']).toBe('string');

    await consumer.stop(2_000);
    expect((await adminChannel.checkQueue(queue)).messageCount).toBe(0);
    expect((await adminChannel.checkQueue(`${queue}.retry.1`)).messageCount).toBe(0);
  });
});

import { describe, expect, it, vi } from 'vitest';
import {
  AuthEventsConsumer,
  type AuthEventsConsumerOptions,
} from '../../src/consumers/auth-events.consumer';
import type { AuthEventsService } from '../../src/services/auth-events.service';
import { authEventsService } from '../../src/services/auth-events.service';
import type { AuthEventDecision } from '../../src/services/auth-events.service';
import {
  eventBody,
  makeRegistrationEvent,
} from '../helpers/auth-events';
import {
  FakeConnection,
  deferred,
  flushAsync,
  makeTestMessage,
  waitFor,
} from '../helpers/fake-amqp';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

function makeServiceStub(ingest: AuthEventsService['ingestEvent']) {
  return { ingestEvent: vi.fn(ingest) };
}

function createConsumer(options: Partial<AuthEventsConsumerOptions> = {}): {
  consumer: AuthEventsConsumer;
  connections: FakeConnection[];
  connect: ReturnType<typeof vi.fn>;
} {
  const connections: FakeConnection[] = [];
  const connect = vi.fn(async () => {
    const connection = new FakeConnection();
    connections.push(connection);
    return connection.asChannelModel();
  });
  const consumer = new AuthEventsConsumer({
    url: 'amqp://test',
    exchange: 'auth.events.test',
    queue: 'q.user-service.auth-events.test',
    bindingKey: 'auth.user.#',
    prefetch: 7,
    maxRetries: 5,
    retryBaseMs: 1_000,
    retryMaxMs: 600_000,
    service: makeServiceStub(async () => ({ action: 'ack', status: 'applied' })),
    connect,
    log: silentLog,
    startupMaxAttempts: 1,
    reconnectBaseMs: 5,
    reconnectMaxMs: 10,
    connectTimeoutMs: 5_000,
    confirmTimeoutMs: 200,
    stopTimeoutMs: 500,
    ...options,
  });
  return { consumer, connections, connect };
}

describe('AuthEventsConsumer lifecycle', () => {
  it('declares durable topology, registers manual-ack consumer and marks ready only afterwards', async () => {
    const connection = new FakeConnection();
    const gate = deferred<void>();
    connection.channel.consumeGate = gate.promise;
    const connect = vi.fn(async () => connection.asChannelModel());
    const { consumer } = createConsumer({
      connect,
      maxRetries: 5,
      startupMaxAttempts: 1,
    });

    expect(consumer.isReady()).toBe(false);
    const startPromise = consumer.start();
    await waitFor(() => connection.channel.consume.mock.calls.length > 0);

    expect(consumer.isReady()).toBe(false);
    gate.resolve();
    await startPromise;
    expect(consumer.isReady()).toBe(true);

    expect(connect).toHaveBeenCalledWith('amqp://test', { timeout: 5_000 });
    expect(connection.channel.prefetch).toHaveBeenCalledWith(7);
    expect(connection.channel.assertExchange).toHaveBeenCalledWith('auth.events.test', 'topic', {
      durable: true,
    });
    expect(connection.channel.assertQueue).toHaveBeenCalledWith(
      'q.user-service.auth-events.test.dlq',
      { durable: true },
    );
    expect(connection.channel.assertQueue).toHaveBeenCalledWith(
      'q.user-service.auth-events.test',
      { durable: true },
    );
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(connection.channel.assertQueue).toHaveBeenCalledWith(
        `q.user-service.auth-events.test.retry.${attempt}`,
        {
          durable: true,
          arguments: {
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': 'q.user-service.auth-events.test',
          },
        },
      );
    }
    expect(connection.channel.bindQueue).toHaveBeenCalledWith(
      'q.user-service.auth-events.test',
      'auth.events.test',
      'auth.user.#',
    );
    expect(connection.channel.consumedOptions).toEqual({ noAck: false });

    await consumer.stop();
    expect(consumer.isReady()).toBe(false);
    expect(connection.channel.cancel).toHaveBeenCalledWith(
      'consumer-q.user-service.auth-events.test',
    );
    expect(connection.channel.close).toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();
  });

  it('retries startup with bounded attempts and becomes ready after a later success', async () => {
    let attempts = 0;
    const connection = new FakeConnection();
    const connect = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error('connection refused');
      }
      return connection.asChannelModel();
    });
    const { consumer } = createConsumer({
      connect,
      startupMaxAttempts: 3,
      reconnectBaseMs: 1,
      reconnectMaxMs: 1,
    });

    await consumer.start();

    expect(connect).toHaveBeenCalledTimes(3);
    expect(consumer.isReady()).toBe(true);
    expect(silentLog.warn).toHaveBeenCalledWith(
      'RabbitMQ consumer connection attempt failed',
      expect.objectContaining({ stage: 'startup', attempt: 1, maxAttempts: 3 }),
    );

    await consumer.stop();
  });

  it('stays unready and closes partial resources when topology declaration fails', async () => {
    const connection = new FakeConnection();
    connection.channel.assertQueue.mockRejectedValueOnce(new Error('PRECONDITION_FAILED'));
    const connect = vi.fn(async () => connection.asChannelModel());
    const { consumer } = createConsumer({
      connect,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });

    await consumer.start();

    expect(consumer.isReady()).toBe(false);
    expect(connection.channel.close).toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();
    expect(silentLog.warn).toHaveBeenCalledWith(
      'RabbitMQ consumer connection attempt failed',
      expect.objectContaining({ stage: 'startup', attempt: 1 }),
    );

    await consumer.stop();
  });

  it('clears readiness on channel/connection close and reconnects single-flight', async () => {
    const { consumer, connections } = createConsumer({
      startupMaxAttempts: 1,
      reconnectBaseMs: 1,
      reconnectMaxMs: 1,
    });

    await consumer.start();
    expect(consumer.isReady()).toBe(true);
    expect(connections).toHaveLength(1);

    connections[0]!.channel.simulateClose();
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 2);
    expect(connections[1]!.channel.consume).toHaveBeenCalled();
    expect(connections[1]!.channel.assertExchange).toHaveBeenCalled();

    connections[1]!.channel.simulateClose();
    connections[1]!.simulateClose();
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 3);
    expect(connections).toHaveLength(3);

    connections[2]!.simulateClose();
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 4);

    await consumer.stop();
    expect(consumer.isReady()).toBe(false);
  });

  it('clears readiness immediately on channel/connection error events and reconnects', async () => {
    const { consumer, connections } = createConsumer({
      startupMaxAttempts: 1,
      reconnectBaseMs: 1,
      reconnectMaxMs: 1,
    });

    await consumer.start();
    expect(consumer.isReady()).toBe(true);

    connections[0]!.channel.emit('error', new Error('channel read failed'));
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 2);
    expect(connections[1]!.channel.consume).toHaveBeenCalled();

    connections[1]!.emit('error', new Error('connection heartbeat failed'));
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 3);
    expect(connections[2]!.channel.assertQueue).toHaveBeenCalledWith(
      'q.user-service.auth-events.test.dlq',
      { durable: true },
    );

    await consumer.stop();
  });

  it('closes partial resources and stays unready when consumer registration fails', async () => {
    const connection = new FakeConnection();
    connection.channel.consume.mockRejectedValueOnce(new Error('ACCESS_REFUSED'));
    const connect = vi.fn(async () => connection.asChannelModel());
    const { consumer } = createConsumer({
      connect,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });

    await consumer.start();

    expect(consumer.isReady()).toBe(false);
    expect(connection.channel.close).toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();

    await consumer.stop();
  });

  it('waits for in-flight message handling during graceful shutdown', async () => {
    const pendingDecision = deferred<AuthEventDecision>();
    const service = makeServiceStub(async () => pendingDecision.promise);
    const { consumer, connections } = createConsumer({
      service,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.autoConfirm = true;

    connection.channel.deliver(makeTestMessage(eventBody(makeRegistrationEvent())));
    await waitFor(() => service.ingestEvent.mock.calls.length === 1);

    let stopped = false;
    const stopPromise = consumer.stop(500).then(() => {
      stopped = true;
    });
    expect(consumer.isReady()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stopped).toBe(false);
    expect(connection.channel.cancel).toHaveBeenCalled();

    pendingDecision.resolve({ action: 'ack', status: 'applied' });
    await stopPromise;

    expect(stopped).toBe(true);
    expect(connection.channel.ack).toHaveBeenCalledTimes(1);
    expect(connection.channel.close).toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();
  });

  it('bounds shutdown when consumer cancellation and broker close hang', async () => {
    const { consumer, connections } = createConsumer({
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.cancel.mockImplementationOnce(() => new Promise(() => {}));
    connection.channel.close.mockImplementationOnce(() => new Promise(() => {}));
    connection.close.mockImplementationOnce(() => new Promise(() => {}));

    const startedAt = Date.now();
    await consumer.stop(60);
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(1_000);
    expect(connection.channel.cancel).toHaveBeenCalledWith(
      'consumer-q.user-service.auth-events.test',
    );
    expect(connection.channel.close).toHaveBeenCalled();
    expect(connection.close).toHaveBeenCalled();
    expect(consumer.isReady()).toBe(false);
  });

  it('attempts connection close even when active channel close hangs on failure', async () => {
    const { consumer, connections } = createConsumer({
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.close.mockImplementationOnce(() => new Promise(() => {}));

    connection.channel.simulateClose();
    await waitFor(() => connection.close.mock.calls.length > 0);

    expect(consumer.isReady()).toBe(false);
    expect(connection.close).toHaveBeenCalled();
    expect(connection.closed).toBe(true);
    await consumer.stop(10);
  });
});

describe('AuthEventsConsumer message handling', () => {
  it('acknowledges the original only after confirmed retry publication with retry metadata', async () => {
    const service = makeServiceStub(async () => ({
      action: 'retry',
      reasonCode: 'PROJECTION_DB_ERROR',
    }));
    const { consumer, connections } = createConsumer({
      service,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    const message = makeTestMessage(eventBody(makeRegistrationEvent()), {
      'x-retry-count': 0,
    });

    connection.channel.deliver(message);
    await waitFor(() => connection.channel.pendingConfirms.length === 1);

    expect(connection.channel.ack).not.toHaveBeenCalled();
    expect(connection.channel.sent).toHaveLength(1);
    const sent = connection.channel.sent[0]!;
    expect(sent.queue).toBe('q.user-service.auth-events.test.retry.1');
    expect(sent.options).toMatchObject({
      persistent: true,
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      messageId: 'message-test-1',
      headers: {
        'x-retry-count': 1,
        'x-last-error-code': 'PROJECTION_DB_ERROR',
      },
    });
    const expiration = Number(sent.options?.expiration);
    expect(expiration).toBeGreaterThanOrEqual(500);
    expect(expiration).toBeLessThanOrEqual(1000);

    connection.channel.confirmNext(null);
    await flushAsync();
    await waitFor(() => connection.channel.ack.mock.calls.length === 1);
    expect(connection.channel.ack).toHaveBeenCalledWith(message);
    await consumer.stop();
  });

  it('routes malformed JSON and malformed events to DLQ and acknowledges unsupported valid events', async () => {
    const { consumer, connections } = createConsumer({
      service: authEventsService,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.autoConfirm = true;

    const invalidJsonMessage = makeTestMessage(Buffer.from('{bad', 'utf8'));
    connection.channel.deliver(invalidJsonMessage);
    await waitFor(() => connection.channel.ack.mock.calls.length === 1);
    expect(connection.channel.sent[0]).toMatchObject({
      queue: 'q.user-service.auth-events.test.dlq',
      options: {
        persistent: true,
        headers: {
          'x-dlq-reason-code': 'INVALID_JSON',
        },
      },
    });

    const malformedEventMessage = makeTestMessage(
      eventBody(makeRegistrationEvent({ data: { userId: 'missing-fields' } })),
    );
    connection.channel.deliver(malformedEventMessage);
    await waitFor(() => connection.channel.ack.mock.calls.length === 2);
    expect(connection.channel.sent[1]).toMatchObject({
      queue: 'q.user-service.auth-events.test.dlq',
      options: {
        headers: {
          'x-dlq-reason-code': 'INVALID_EVENT',
        },
      },
    });

    const unsupportedMessage = makeTestMessage(
      eventBody(
        makeRegistrationEvent({
          eventType: 'auth.user.password_reset',
          data: {
            userId: '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b',
            email: 'alice@example.com',
            resetAt: '2026-12-21T12:20:00.000Z',
          },
        }),
      ),
    );
    connection.channel.deliver(unsupportedMessage);
    await waitFor(() => connection.channel.ack.mock.calls.length === 3);
    expect(connection.channel.sent).toHaveLength(2);
    expect(connection.channel.ack).toHaveBeenLastCalledWith(unsupportedMessage);

    await consumer.stop();
  });

  it('moves exhausted retries to DLQ with metadata after maximum retry count', async () => {
    const service = makeServiceStub(async () => ({
      action: 'dlq',
      reasonCode: 'PROJECTION_DB_ERROR',
    }));
    const { consumer, connections } = createConsumer({
      service,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.autoConfirm = true;

    connection.channel.deliver(
      makeTestMessage(eventBody(makeRegistrationEvent()), {
        'x-retry-count': 5,
        'x-last-error-code': 'PROJECTION_DB_ERROR',
      }),
    );
    await waitFor(() => connection.channel.ack.mock.calls.length === 1);

    expect(connection.channel.sent[0]).toMatchObject({
      queue: 'q.user-service.auth-events.test.dlq',
      options: {
        persistent: true,
        headers: {
          'x-retry-count': 5,
          'x-last-error-code': 'PROJECTION_DB_ERROR',
          'x-dlq-reason-code': 'PROJECTION_DB_ERROR',
        },
      },
    });
    expect(typeof connection.channel.sent[0]?.options?.headers?.['x-dlq-at']).toBe('string');
    await consumer.stop();
  });

  it('handles unexpected handler rejection and confirm failures without unhandled rejections or tight nack loops', async () => {
    const service = makeServiceStub(async () => {
      throw new Error('unexpected handler bug');
    });
    const { consumer, connections } = createConsumer({
      service,
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const connection = connections[0]!;
    connection.channel.autoConfirm = true;

    connection.channel.deliver(makeTestMessage(eventBody(makeRegistrationEvent())));
    await waitFor(() => connection.channel.ack.mock.calls.length === 1);
    expect(connection.channel.sent[0]).toMatchObject({
      queue: 'q.user-service.auth-events.test.retry.1',
      options: {
        headers: {
          'x-retry-count': 1,
          'x-last-error-code': 'UNEXPECTED_PROCESSING_ERROR',
        },
      },
    });

    connection.channel.autoConfirm = false;
    connection.channel.deliver(makeTestMessage(eventBody(makeRegistrationEvent())));
    await waitFor(() => connection.channel.pendingConfirms.length === 1);
    connection.channel.confirmNext(new Error('broker nack'));
    await waitFor(() => !consumer.isReady());
    await waitFor(() => connection.channel.close.mock.calls.length > 0);

    expect(connection.channel.ack).toHaveBeenCalledTimes(1);
    expect(connection.channel.nack).not.toHaveBeenCalled();
    await consumer.stop();
  });
});

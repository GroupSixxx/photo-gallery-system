import { describe, expect, it, vi } from 'vitest';
import {
  MediaEventsConsumer,
  type MediaEventsConsumerOptions,
  MEDIA_EVENTS_BINDING_KEY,
  MEDIA_EVENTS_EXCHANGE,
  MEDIA_EVENTS_QUEUE,
} from '../../src/consumers/media-events.consumer';
import type { MediaEventDecision } from '../../src/services/media-events.service';
import {
  FakeConnection,
  deferred,
  makeTestMessage,
  waitFor,
} from '../helpers/fake-amqp';

const silentLog = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

function makeServiceStub(
  ingest: (rawBody: Buffer, retryCount: number, maxRetries: number) => Promise<MediaEventDecision>,
) {
  return { ingestEvent: vi.fn(ingest) };
}

function createConsumer(options: Partial<MediaEventsConsumerOptions> = {}) {
  const connections: FakeConnection[] = [];
  const connect = vi.fn(async () => {
    const connection = new FakeConnection();
    connections.push(connection);
    return connection.asChannelModel();
  });
  const consumer = new MediaEventsConsumer({
    url: 'amqp://test',
    exchange: 'media.events.test',
    queue: 'q.album-service.media-events.test',
    bindingKey: 'media.deleted',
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

describe('MediaEventsConsumer', () => {
  it('uses the documented default exchange, queue and binding constants', () => {
    expect(MEDIA_EVENTS_EXCHANGE).toBe('media.events');
    expect(MEDIA_EVENTS_QUEUE).toBe('q.album-service.media-events');
    expect(MEDIA_EVENTS_BINDING_KEY).toBe('media.deleted');
  });

  it('declares durable topology, manual-ack consumer and marks ready only afterwards', async () => {
    const connection = new FakeConnection();
    const gate = deferred<void>();
    connection.channel.consumeGate = gate.promise;
    const connect = vi.fn(async () => connection.asChannelModel());
    const { consumer } = createConsumer({ connect, maxRetries: 3 });

    expect(consumer.isReady()).toBe(false);
    const startPromise = consumer.start();
    await waitFor(() => connection.channel.consume.mock.calls.length > 0);
    expect(consumer.isReady()).toBe(false);

    gate.resolve();
    await startPromise;
    expect(consumer.isReady()).toBe(true);

    expect(connect).toHaveBeenCalledWith('amqp://test', { timeout: 5_000 });
    expect(connection.channel.prefetch).toHaveBeenCalledWith(7);
    expect(connection.channel.assertExchange).toHaveBeenCalledWith(
      'media.events.test',
      'topic',
      { durable: true },
    );
    expect(connection.channel.assertQueue).toHaveBeenCalledWith(
      'q.album-service.media-events.test.dlq',
      { durable: true },
    );
    expect(connection.channel.assertQueue).toHaveBeenCalledWith(
      'q.album-service.media-events.test',
      { durable: true },
    );
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect(connection.channel.assertQueue).toHaveBeenCalledWith(
        `q.album-service.media-events.test.retry.${attempt}`,
        {
          durable: true,
          arguments: {
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': 'q.album-service.media-events.test',
          },
        },
      );
    }
    expect(connection.channel.bindQueue).toHaveBeenCalledWith(
      'q.album-service.media-events.test',
      'media.events.test',
      'media.deleted',
    );
    expect(connection.channel.consumedOptions).toEqual({ noAck: false });

    await consumer.stop();
    expect(consumer.isReady()).toBe(false);
    expect(connection.channel.cancel).toHaveBeenCalledWith(
      'consumer-q.album-service.media-events.test',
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

  it('closes partial resources and stays unready when topology declaration fails', async () => {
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

    connections[1]!.channel.simulateClose();
    connections[1]!.simulateClose();
    expect(consumer.isReady()).toBe(false);
    await waitFor(() => consumer.isReady() && connections.length === 3);
    expect(connections).toHaveLength(3);
    await consumer.stop();
  });

  it('routes retryable failures to .retry.<n> with expiration and only acks after confirm', async () => {
    const connection = new FakeConnection();
    const connect = vi.fn(async () => connection.asChannelModel());
    const service = makeServiceStub(async () => ({
      action: 'retry',
      reasonCode: 'MEMBERSHIP_CLEANUP_DB_ERROR',
    }));
    const { consumer } = createConsumer({ connect, service, maxRetries: 2 });
    await consumer.start();

    const channel = connection.channel;
    channel.deliver(makeTestMessage(Buffer.from('{}'), { 'x-retry-count': 0 }));

    await waitFor(() => channel.sent.length === 1);
    const sent = channel.sent[0]!;
    expect(sent.queue).toBe('q.album-service.media-events.test.retry.1');
    expect(sent.options).toMatchObject({
      persistent: true,
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      headers: expect.objectContaining({
        'x-retry-count': 1,
        'x-last-error-code': 'MEMBERSHIP_CLEANUP_DB_ERROR',
      }),
    });
    expect(Number(sent.options?.expiration)).toBeGreaterThanOrEqual(500);
    expect(Number(sent.options?.expiration)).toBeLessThanOrEqual(1000);
    expect(channel.ack).not.toHaveBeenCalled();

    channel.confirmNext();
    await waitFor(() => channel.ack.mock.calls.length === 1);

    // At max retries a further retry decision goes to the DLQ.
    channel.deliver(makeTestMessage(Buffer.from('{}'), { 'x-retry-count': 2 }));
    await waitFor(() => channel.sent.length === 2);
    expect(channel.sent[1]!.queue).toBe('q.album-service.media-events.test.dlq');
    expect(channel.sent[1]!.options?.headers).toMatchObject({
      'x-dlq-reason-code': 'MEMBERSHIP_CLEANUP_DB_ERROR',
    });
    channel.confirmNext();
    await waitFor(() => channel.ack.mock.calls.length === 2);

    await consumer.stop();
  });

  it('routes permanent failures to DLQ and acknowledges only after confirm', async () => {
    const connection = new FakeConnection();
    const connect = vi.fn(async () => connection.asChannelModel());
    const service = makeServiceStub(async () => ({ action: 'dlq', reasonCode: 'INVALID_JSON' }));
    const { consumer } = createConsumer({ connect, service });
    await consumer.start();
    const channel = connection.channel;

    channel.deliver(makeTestMessage(Buffer.from('{bad'), {}));
    await waitFor(() => channel.sent.length === 1);
    expect(channel.sent[0]!.queue).toBe('q.album-service.media-events.test.dlq');
    expect(channel.sent[0]!.options?.headers).toMatchObject({
      'x-dlq-reason-code': 'INVALID_JSON',
    });
    expect(channel.ack).not.toHaveBeenCalled();
    channel.confirmNext();
    await waitFor(() => channel.ack.mock.calls.length === 1);

    await consumer.stop();
  });

  it('maps unexpected handler rejections to retry or DLQ without acking on failure', async () => {
    const connection = new FakeConnection();
    const connect = vi.fn(async () => connection.asChannelModel());
    const service = makeServiceStub(async () => {
      throw new Error('unexpected');
    });
    const { consumer } = createConsumer({ connect, service, maxRetries: 1 });
    await consumer.start();
    const channel = connection.channel;

    channel.deliver(makeTestMessage(Buffer.from('{}'), { 'x-retry-count': 0 }));
    await waitFor(() => channel.sent.length === 1);
    expect(channel.sent[0]!.queue).toBe('q.album-service.media-events.test.retry.1');
    expect(channel.sent[0]!.options?.headers).toMatchObject({
      'x-last-error-code': 'UNEXPECTED_PROCESSING_ERROR',
    });
    channel.confirmNext();
    await waitFor(() => channel.ack.mock.calls.length === 1);

    channel.deliver(makeTestMessage(Buffer.from('{}'), { 'x-retry-count': 1 }));
    await waitFor(() => channel.sent.length === 2);
    expect(channel.sent[1]!.queue).toBe('q.album-service.media-events.test.dlq');
    expect(channel.sent[1]!.options?.headers).toMatchObject({
      'x-dlq-reason-code': 'UNEXPECTED_PROCESSING_ERROR',
    });
    channel.confirmNext();
    await waitFor(() => channel.ack.mock.calls.length === 2);
    await consumer.stop();
  });

  it('does not ack and drops connection when retry/DLQ publish confirm fails', async () => {
    const { consumer, connections } = createConsumer({
      service: makeServiceStub(async () => ({ action: 'dlq', reasonCode: 'INVALID_EVENT' })),
      startupMaxAttempts: 1,
      reconnectBaseMs: 60_000,
      reconnectMaxMs: 60_000,
    });
    await consumer.start();
    const channel = connections[0]!.channel;

    channel.deliver(makeTestMessage(Buffer.from('{}'), {}));
    await waitFor(() => channel.sent.length === 1);
    channel.confirmNext(new Error('nack'));
    await waitFor(() => !consumer.isReady());
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.close).toHaveBeenCalled();
    expect(connections[0]!.close).toHaveBeenCalled();
    await consumer.stop();
  });

  it('waits for in-flight message handling during graceful shutdown', async () => {
    const pendingDecision = deferred<MediaEventDecision>();
    const service = makeServiceStub(async () => pendingDecision.promise);
    const { consumer } = createConsumer({
      service,
      startupMaxAttempts: 1,
      stopTimeoutMs: 500,
    });
    await consumer.start();
    const connection = (consumer as unknown as { active: { connection: FakeConnection } }).active;
    const channel = connection.connection.channel;

    channel.deliver(makeTestMessage(Buffer.from('{}'), {}));
    await waitFor(() => service.ingestEvent.mock.calls.length === 1);

    let stopped = false;
    const stopPromise = consumer.stop(1_000).then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(stopped).toBe(false);

    pendingDecision.resolve({ action: 'ack', status: 'applied' });
    await stopPromise;
    expect(stopped).toBe(true);
    expect(channel.ack).toHaveBeenCalledTimes(1);
    expect(consumer.isReady()).toBe(false);
  });
});

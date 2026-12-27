import * as amqp from 'amqplib';
import { config } from '../../src/config';
import { getDlqName, getRetryQueueName } from '../../src/utils/retry';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
type AmqpChannel = Awaited<ReturnType<AmqpConnection['createChannel']>>;

export interface TestRabbitMqHandle {
  connection: AmqpConnection;
  channel: AmqpChannel;
  exchange: string;
  queue: string;
}

export async function createTemporaryTestQueue(
  exchange: string,
  bindingPattern = 'sharing.#',
): Promise<TestRabbitMqHandle> {
  if (!exchange.includes('test')) {
    throw new Error(`Refusing to bind test queue to non-test exchange: ${exchange}`);
  }
  const connection = await amqp.connect(config.RABBITMQ_URL, { timeout: 10_000 });
  const channel = await connection.createChannel();
  await channel.assertExchange(exchange, 'topic', { durable: true });
  const asserted = await channel.assertQueue('', { exclusive: true, autoDelete: true });
  await channel.bindQueue(asserted.queue, exchange, bindingPattern);
  return { connection, channel, exchange, queue: asserted.queue };
}

export async function waitForQueueMessage(
  handle: TestRabbitMqHandle,
  timeoutMs = 5_000,
): Promise<amqp.GetMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const message = await handle.channel.get(handle.queue, { noAck: true });
    if (message) {
      return message;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for AMQP message on ${handle.queue}`);
}

export async function waitForNamedQueueMessage(
  url: string,
  queue: string,
  timeoutMs = 5_000,
): Promise<amqp.GetMessage> {
  const connection = await amqp.connect(url, { timeout: 10_000 });
  const channel = await connection.createChannel();
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const message = await channel.get(queue, { noAck: true });
      if (message) {
        return message;
      }
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
    throw new Error(`Timed out waiting for AMQP message on ${queue}`);
  } finally {
    await channel.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
}

export async function cleanupConsumerQueues(
  url: string,
  exchange: string,
  mainQueue: string,
  maxRetries: number,
): Promise<void> {
  if (!exchange.includes('test')) {
    throw new Error(`Refusing to delete non-test topology on exchange: ${exchange}`);
  }
  const connection = await amqp.connect(url, { timeout: 10_000 });
  const channel = await connection.createChannel();
  try {
    await channel.deleteQueue(mainQueue).catch(() => undefined);
    await channel.deleteQueue(getDlqName(mainQueue)).catch(() => undefined);
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      await channel.deleteQueue(getRetryQueueName(mainQueue, attempt)).catch(() => undefined);
    }
    await channel.deleteExchange(exchange).catch(() => undefined);
  } finally {
    await channel.close().catch(() => undefined);
    await connection.close().catch(() => undefined);
  }
}

export async function closeTestQueueHandle(handle: TestRabbitMqHandle | null): Promise<void> {
  if (!handle) {
    return;
  }
  await handle.channel.close().catch(() => undefined);
  await handle.connection.close().catch(() => undefined);
}

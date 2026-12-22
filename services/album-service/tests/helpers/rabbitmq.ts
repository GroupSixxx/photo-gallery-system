import { randomUUID } from 'node:crypto';
import * as amqp from 'amqplib';
import { config } from '../../src/config';

export type TestAmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;
export type TestAmqpChannel = Awaited<ReturnType<TestAmqpConnection['createConfirmChannel']>>;

/**
 * Generate a unique, test-only RabbitMQ resource name so parallel or repeated
 * runs never share exchanges, queues, retry queues or DLQs with another suite
 * or with real infrastructure names.
 */
export function uniqueRabbitName(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9._-]/g, '-');
  return `${safePrefix}.test.${Date.now()}.${randomUUID().slice(0, 8)}`;
}

export async function connectTestRabbit(): Promise<{
  connection: TestAmqpConnection;
  channel: TestAmqpChannel;
}> {
  const connection = await amqp.connect(config.RABBITMQ_URL, { timeout: 5_000 });
  try {
    const channel = await connection.createConfirmChannel();
    // RabbitMQ closes a channel when a test deletes a resource that does not
    // exist. Surface that through rejected calls, not unhandled EventEmitter
    // errors, so cleanup remains best-effort.
    channel.on('error', () => undefined);
    return { connection, channel };
  } catch (error) {
    try {
      await connection.close();
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
}

export async function closeTestRabbit(
  connection: TestAmqpConnection,
  channel: TestAmqpChannel,
): Promise<void> {
  try {
    await channel.close();
  } catch {
    // Already closed.
  }
  try {
    await connection.close();
  } catch {
    // Already closed.
  }
}

export async function deleteRabbitResources(
  channel: TestAmqpChannel,
  resources: { exchange?: string; queues?: string[] },
): Promise<void> {
  for (const queue of resources.queues ?? []) {
    try {
      await channel.deleteQueue(queue);
    } catch {
      // Resource may not have been declared (for example a failed topology setup).
    }
  }
  if (resources.exchange) {
    try {
      await channel.deleteExchange(resources.exchange);
    } catch {
      // Exchange may not have been declared.
    }
  }
}

export async function waitForCondition<T>(
  check: () => T | Promise<T>,
  options: { timeoutMs?: number; intervalMs?: number; description?: string } = {},
): Promise<NonNullable<T>> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const intervalMs = options.intervalMs ?? 25;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    const result = await check();
    if (result) {
      return result as NonNullable<T>;
    }
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for ${options.description ?? 'condition'}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

export function publishConfirmed(
  channel: TestAmqpChannel,
  exchange: string,
  routingKey: string,
  body: Buffer,
  options: amqp.Options.Publish = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    channel.publish(exchange, routingKey, body, options, (error) => {
      if (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } else {
        resolve();
      }
    });
  });
}

export async function getNextMessage(
  channel: TestAmqpChannel,
  queue: string,
  timeoutMs = 5_000,
): Promise<amqp.GetMessage> {
  return waitForCondition(
    async () => {
      const message = await channel.get(queue, { noAck: false });
      if (!message) {
        return null;
      }
      channel.ack(message);
      return message;
    },
    { timeoutMs, description: `message on queue ${queue}` },
  );
}

export async function expectNoMessage(
  channel: TestAmqpChannel,
  queue: string,
  waitMs = 200,
): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, waitMs));
  const message = await channel.get(queue, { noAck: false });
  if (message) {
    channel.ack(message);
    throw new Error(`Unexpected message on queue ${queue}`);
  }
}

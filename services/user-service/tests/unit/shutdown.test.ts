import { describe, expect, it, vi } from 'vitest';
import { runShutdown } from '../../src/lib/shutdown';
import { deferred, flushAsync } from '../helpers/fake-amqp';

function createSteps(overrides: Partial<Parameters<typeof runShutdown>[0]> = {}) {
  const order: string[] = [];
  const steps = {
    stopConsumer: vi.fn(async () => {
      order.push('stopConsumer');
    }),
    closeHttpServer: vi.fn(async () => {
      order.push('closeHttpServer');
    }),
    closeRedis: vi.fn(async () => {
      order.push('closeRedis');
    }),
    disconnectPrisma: vi.fn(async () => {
      order.push('disconnectPrisma');
    }),
    ...overrides,
  };
  const exit = vi.fn();
  return { steps, exit, order };
}

describe('runShutdown', () => {
  it('waits for consumer drain and HTTP close before releasing Redis and Prisma', async () => {
    const consumer = deferred<void>();
    const http = deferred<void>();
    const { steps, exit, order } = createSteps({
      stopConsumer: vi.fn(async () => {
        order.push('stopConsumer');
        await consumer.promise;
      }),
      closeHttpServer: vi.fn(async () => {
        order.push('closeHttpServer');
        await http.promise;
      }),
    });

    const log = { error: vi.fn() };
    const shutdown = runShutdown(steps, { log, exit });
    await flushAsync();
    expect(steps.closeRedis).not.toHaveBeenCalled();
    expect(steps.disconnectPrisma).not.toHaveBeenCalled();

    consumer.resolve();
    await flushAsync();
    expect(steps.closeRedis).not.toHaveBeenCalled();

    http.resolve();
    await shutdown;

    expect(order).toEqual([
      'stopConsumer',
      'closeHttpServer',
      'closeRedis',
      'disconnectPrisma',
    ]);
    expect(exit).toHaveBeenCalledWith(0);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('attempts every cleanup step, logs failures without rejecting and exits non-zero', async () => {
    const consumerError = new Error('consumer stop failed');
    const redisError = new Error('redis quit failed');
    const { steps, exit } = createSteps({
      stopConsumer: vi.fn().mockRejectedValue(consumerError),
      closeHttpServer: vi.fn().mockResolvedValue(undefined),
      closeRedis: vi.fn().mockRejectedValue(redisError),
      disconnectPrisma: vi.fn().mockResolvedValue(undefined),
    });

    const log = { error: vi.fn() };
    await expect(runShutdown(steps, { log, exit })).resolves.toBeUndefined();

    expect(steps.closeHttpServer).toHaveBeenCalledTimes(1);
    expect(steps.closeRedis).toHaveBeenCalledTimes(1);
    expect(steps.disconnectPrisma).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith('Graceful shutdown step failed', {
      step: 'consumer',
      reason: 'consumer stop failed',
    });
    expect(log.error).toHaveBeenCalledWith('Graceful shutdown step failed', {
      step: 'redis',
      reason: 'redis quit failed',
    });
    expect(exit).toHaveBeenCalledWith(1);
  });
});

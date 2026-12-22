import { describe, expect, it, vi } from 'vitest';
import { runShutdown, type ShutdownSteps } from '../../src/lib/shutdown';
import { deferred } from '../helpers/fake-amqp';

function steps(overrides: Partial<ShutdownSteps> = {}): ShutdownSteps {
  return {
    stopConsumer: vi.fn(async () => undefined),
    stopOutbox: vi.fn(async () => undefined),
    closeHttpServer: vi.fn(async () => undefined),
    closeRedis: vi.fn(async () => undefined),
    disconnectPrisma: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe('Graceful shutdown coordinator', () => {
  it('drains consumer, outbox and HTTP before releasing Redis and Prisma', async () => {
    const order: string[] = [];
    const consumerGate = deferred<void>();
    const httpGate = deferred<void>();

    const shutdown = steps({
      stopConsumer: vi.fn(async () => {
        order.push('consumer-start');
        await consumerGate.promise;
        order.push('consumer-done');
      }),
      stopOutbox: vi.fn(async () => {
        order.push('outbox');
      }),
      closeHttpServer: vi.fn(async () => {
        order.push('http-start');
        await httpGate.promise;
        order.push('http-done');
      }),
      closeRedis: vi.fn(async () => {
        order.push('redis');
      }),
      disconnectPrisma: vi.fn(async () => {
        order.push('prisma');
      }),
    });
    const exit = vi.fn();
    const log = { error: vi.fn() };

    const run = runShutdown(shutdown, { log, exit });

    await Promise.resolve();
    expect(order).toContain('consumer-start');
    expect(order).toContain('outbox');
    expect(order).toContain('http-start');
    expect(order).not.toContain('redis');
    expect(order).not.toContain('prisma');
    expect(exit).not.toHaveBeenCalled();

    consumerGate.resolve();
    httpGate.resolve();
    await run;

    expect(order.indexOf('redis')).toBeGreaterThan(order.indexOf('consumer-done'));
    expect(order.indexOf('redis')).toBeGreaterThan(order.indexOf('http-done'));
    expect(order.indexOf('prisma')).toBeGreaterThan(order.indexOf('redis'));
    expect(exit).toHaveBeenCalledWith(0);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('attempts every cleanup step and exits non-zero when any step fails', async () => {
    const localSteps = steps({
      stopConsumer: vi.fn(async () => {
        throw new Error('consumer drain failed');
      }),
      stopOutbox: vi.fn(async () => {
        throw new Error('outbox stop failed');
      }),
      closeHttpServer: vi.fn(async () => undefined),
      closeRedis: vi.fn(async () => {
        throw new Error('redis failed');
      }),
      disconnectPrisma: vi.fn(async () => undefined),
    });
    const exit = vi.fn();
    const log = { error: vi.fn() };

    await runShutdown(localSteps, { log, exit });

    expect(localSteps.stopConsumer).toHaveBeenCalled();
    expect(localSteps.stopOutbox).toHaveBeenCalled();
    expect(localSteps.closeHttpServer).toHaveBeenCalled();
    expect(localSteps.closeRedis).toHaveBeenCalled();
    expect(localSteps.disconnectPrisma).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
    expect(log.error).toHaveBeenCalledTimes(3);
    expect(log.error).toHaveBeenCalledWith(
      'Graceful shutdown step failed',
      expect.objectContaining({ step: 'consumer', reason: 'consumer drain failed' }),
    );
  });

  it('handles non-Error rejections safely', async () => {
    const exit = vi.fn();
    const log = { error: vi.fn() };
    const localSteps = steps({
      stopOutbox: vi.fn(async () => {
        throw 'string failure';
      }),
    });

    await runShutdown(localSteps, { log, exit });

    expect(exit).toHaveBeenCalledWith(1);
    expect(log.error).toHaveBeenCalledWith(
      'Graceful shutdown step failed',
      expect.objectContaining({ step: 'outbox', reason: 'unknown' }),
    );
  });
});

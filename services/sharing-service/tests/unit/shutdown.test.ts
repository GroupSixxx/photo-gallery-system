import { describe, expect, it, vi } from 'vitest';
import { runShutdown } from '../../src/lib/shutdown';

describe('Graceful shutdown orchestrator', () => {
  it('closes consumers, outbox, and HTTP server before closing Redis and Prisma', async () => {
    const order: string[] = [];
    const exit = vi.fn();

    await runShutdown(
      {
        stopConsumers: async () => {
          order.push('consumers');
        },
        stopOutbox: async () => {
          order.push('outbox');
        },
        closeHttpServer: async () => {
          order.push('http');
        },
        closeRedis: async () => {
          order.push('redis');
        },
        disconnectPrisma: async () => {
          order.push('prisma');
        },
      },
      { exit },
    );

    expect(order.slice(0, 3).sort()).toEqual(['consumers', 'http', 'outbox']);
    expect(order.slice(3)).toEqual(['redis', 'prisma']);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits with code 1 when any shutdown step throws while completing remaining cleanup', async () => {
    const exit = vi.fn();
    const errorLog = vi.fn();
    const disconnectPrisma = vi.fn().mockResolvedValue(undefined);

    await runShutdown(
      {
        stopConsumers: async () => {
          throw new Error('consumer timeout');
        },
        stopOutbox: async () => undefined,
        closeHttpServer: async () => undefined,
        closeRedis: async () => undefined,
        disconnectPrisma,
      },
      { log: { error: errorLog }, exit },
    );

    expect(disconnectPrisma).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { runShutdown } from '../../src/lib/shutdown';

describe('runShutdown', () => {
  it('stops consumers, outbox, and HTTP before closing Redis and Prisma', async () => {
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

  it('still executes all cleanup steps and exits with code 1 when one fails', async () => {
    const closed: string[] = [];
    const exit = vi.fn();
    const errorLog = vi.fn();

    await runShutdown(
      {
        stopConsumers: async () => {
          throw new Error('consumer stop failed');
        },
        stopOutbox: async () => {
          closed.push('outbox');
        },
        closeHttpServer: async () => {
          closed.push('http');
        },
        closeRedis: async () => {
          closed.push('redis');
        },
        disconnectPrisma: async () => {
          closed.push('prisma');
        },
      },
      { log: { error: errorLog }, exit },
    );

    expect(closed).toEqual(['outbox', 'http', 'redis', 'prisma']);
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

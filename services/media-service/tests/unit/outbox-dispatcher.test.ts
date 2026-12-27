import { describe, expect, it, vi } from 'vitest';
import {
  OutboxDispatcher,
  type OutboxEventPublisher,
} from '../../src/events/outbox-dispatcher';
import type { OutboxRepository } from '../../src/events/outbox-repository';

describe('OutboxDispatcher broker readiness', () => {
  it('maintains the RabbitMQ publisher connection even when no outbox events exist', async () => {
    const ensureConnected = vi.fn().mockResolvedValue(undefined);
    const publish = vi.fn();
    const repository = {
      claimBatch: vi.fn().mockResolvedValue([]),
      deletePublishedBefore: vi.fn().mockResolvedValue(0),
    } as unknown as OutboxRepository;
    const publisher: OutboxEventPublisher = { ensureConnected, publish };

    const dispatcher = new OutboxDispatcher({ repository, publisher });
    const result = await dispatcher.runOnce();

    expect(ensureConnected).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
    expect(result.claimed).toBe(0);
  });

  it('keeps the dispatcher cycle healthy when the broker is unavailable and outbox is empty', async () => {
    const ensureConnected = vi.fn().mockRejectedValue(new Error('broker offline'));
    const repository = {
      claimBatch: vi.fn().mockResolvedValue([]),
      deletePublishedBefore: vi.fn().mockResolvedValue(0),
    } as unknown as OutboxRepository;

    const dispatcher = new OutboxDispatcher({
      repository,
      publisher: { ensureConnected, publish: vi.fn() },
    });

    await expect(dispatcher.runOnce()).resolves.toMatchObject({ claimed: 0 });
    expect(ensureConnected).toHaveBeenCalledTimes(1);
  });
});

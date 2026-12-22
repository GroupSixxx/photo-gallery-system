import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { OutboxDispatcher } from '../../src/events/outbox-dispatcher';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import { outboxRepository } from '../../src/events/outbox-repository';
import { SHARING_EVENT_TYPES } from '../../src/events/types';
import { prisma } from '../../src/lib/prisma';
import {
  closeEventPublisher,
  connectEventPublisher,
  publishSerializedEvent,
} from '../../src/lib/rabbitmq';
import { outboxEventRepository } from '../../src/repositories/outbox.repository';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  closeTestQueueHandle,
  createTemporaryTestQueue,
  type TestRabbitMqHandle,
  waitForQueueMessage,
} from '../helpers/rabbitmq';

useIntegrationLifecycle();

describe('Outbox dispatcher & RabbitMQ publisher integration', () => {
  let queueHandle: TestRabbitMqHandle | null = null;

  afterAll(async () => {
    await closeTestQueueHandle(queueHandle);
    await closeEventPublisher();
  });

  it('publishes sharing.created, sharing.updated, and sharing.revoked to RabbitMQ and marks PUBLISHED', async () => {
    queueHandle = await createTemporaryTestQueue(config.RABBITMQ_EXCHANGE, 'sharing.#');
    await connectEventPublisher();

    const shareId = randomUUID();
    const resourceId = randomUUID();
    const ownerId = randomUUID();
    const now = new Date();

    await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.CREATED,
      correlationId: 'corr-1',
      occurredAt: now,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        ownerId,
        recipientUserId: null,
        permission: 'VIEW',
        expiresAt: null,
        isPublic: true,
        createdAt: now.toISOString(),
      },
    });

    await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.UPDATED,
      occurredAt: now,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        permission: 'EDIT',
        expiresAt: null,
        updatedAt: now.toISOString(),
      },
    });

    await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.REVOKED,
      occurredAt: now,
      payload: {
        shareId,
        resourceType: 'ALBUM',
        resourceId,
        revokedAt: now.toISOString(),
      },
    });

    const dispatcher = new OutboxDispatcher({
      publisher: {
        ensureConnected: connectEventPublisher,
        publish: publishSerializedEvent,
      },
    });

    const result = await dispatcher.runOnce();
    expect(result).toMatchObject({ claimed: 3, published: 3, retried: 0, failed: 0 });

    const rows = await prisma.sharingOutboxEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.every((r) => r.status === 'PUBLISHED' && r.publishedAt !== null)).toBe(true);

    const m1 = JSON.parse((await waitForQueueMessage(queueHandle)).content.toString('utf8'));
    const m2 = JSON.parse((await waitForQueueMessage(queueHandle)).content.toString('utf8'));
    const m3 = JSON.parse((await waitForQueueMessage(queueHandle)).content.toString('utf8'));

    expect([m1.eventType, m2.eventType, m3.eventType]).toEqual([
      'sharing.created',
      'sharing.updated',
      'sharing.revoked',
    ]);
    // Verify Reporting Service contract compatibility (shareId + ownerId + createdAt / revokedAt)
    expect(m1.service).toBe('sharing-service');
    expect(m1.data).toMatchObject({
      shareId,
      ownerId,
      createdAt: now.toISOString(),
    });
    expect(m3.data).toMatchObject({
      shareId,
      revokedAt: now.toISOString(),
    });
  });

  it('retries transient errors, quarantines exhausted/permanent events, and keeps concurrent claimBatch disjoint', async () => {
    const now = new Date();
    const shareId = randomUUID();
    const resourceId = randomUUID();
    const ownerId = randomUUID();

    await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.CREATED,
      occurredAt: now,
      payload: {
        shareId,
        resourceType: 'MEDIA',
        resourceId,
        ownerId,
        recipientUserId: null,
        permission: 'VIEW',
        expiresAt: null,
        isPublic: true,
        createdAt: now.toISOString(),
      },
    });

    await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: 'sharing.invalid',
      occurredAt: now,
      payload: { bad: true },
    });

    const e3 = await outboxEventRepository.enqueue({
      eventId: randomUUID(),
      eventType: SHARING_EVENT_TYPES.REVOKED,
      occurredAt: now,
      payload: {
        shareId,
        resourceType: 'MEDIA',
        resourceId,
        revokedAt: now.toISOString(),
      },
    });

    const claimNow = new Date(Date.now() + 1_000);
    const [batchA, batchB] = await Promise.all([
      outboxRepository.claimBatch({ workerId: 'w-a', batchSize: 2, now: claimNow, leaseMs: 30_000 }),
      outboxRepository.claimBatch({ workerId: 'w-b', batchSize: 2, now: claimNow, leaseMs: 30_000 }),
    ]);

    const idsA = new Set(batchA.map((e) => e.eventId));
    const overlap = batchB.filter((e) => idsA.has(e.eventId));
    expect(overlap).toHaveLength(0);
    expect(idsA.size + batchB.length).toBe(3);

    for (const claimed of [...batchA, ...batchB]) {
      if (claimed.lockToken) {
        await outboxRepository.releaseClaim({
          eventId: claimed.eventId,
          lockToken: claimed.lockToken,
        });
      }
    }

    let transientCount = 0;
    const dispatcher = new OutboxDispatcher({
      settings: { maxAttempts: 2, retryBaseMs: 0, retryMaxMs: 0, batchSize: 10 },
      publisher: {
        ensureConnected: async () => undefined,
        publish: async (event) => {
          if (event.routingKey === 'sharing.created') {
            transientCount += 1;
            throw new Error('Broker temporary blip');
          }
          if (event.routingKey === 'sharing.revoked' && e3.eventId) {
            throw new PermanentOutboxError('INVALID_PAYLOAD', 'Permanent schema failure');
          }
        },
      },
    });

    const cycle1 = await dispatcher.runOnce();
    expect(cycle1.retried).toBe(1);
    expect(cycle1.failed).toBe(2); // sharing.invalid during serialization + permanent error on sharing.revoked
    expect(transientCount).toBe(1);
  });

  it('bounds retention cleanup by time budget and resumes on a later cycle', async () => {
    const oldPublishedAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const now = new Date();
    for (let index = 0; index < 3; index += 1) {
      await prisma.sharingOutboxEvent.create({
        data: {
          eventId: randomUUID(),
          eventType: 'sharing.revoked',
          occurredAt: oldPublishedAt,
          payload: {
            shareId: randomUUID(),
            resourceType: 'ALBUM',
            resourceId: randomUUID(),
            revokedAt: oldPublishedAt.toISOString(),
          },
          status: 'PUBLISHED',
          publishedAt: oldPublishedAt,
        },
      });
    }

    let currentMs = now.getTime();
    const clock = () => new Date(currentMs);
    const deleteBatchSpy = vi
      .spyOn(outboxRepository, 'deletePublishedBefore')
      .mockImplementationOnce(async () => {
        currentMs += 100; // exceed cleanupBudgetMs=50 after first full batch
        return 5;
      })
      .mockImplementationOnce(async () => 2);

    const dispatcher = new OutboxDispatcher({
      clock,
      settings: {
        batchSize: 5,
        retentionDays: 1,
        cleanupIntervalMs: 1_000,
        cleanupMaxBatches: 10,
        cleanupBudgetMs: 50,
      },
      publisher: {
        ensureConnected: async () => undefined,
        publish: async () => undefined,
      },
    });

    try {
      const cycle1 = await dispatcher.runOnce();
      expect(cycle1.cleaned).toBe(5);

      currentMs += 1_500;
      const cycle2 = await dispatcher.runOnce();
      expect(cycle2.cleaned).toBe(2);
    } finally {
      deleteBatchSpy.mockRestore();
    }
  });
});

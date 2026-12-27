import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { OutboxDispatcher, type OutboxEventPublisher } from '../../src/events/outbox-dispatcher';
import { outboxRepository } from '../../src/events/outbox-repository';
import { prisma } from '../../src/lib/prisma';
import { closeEventPublisher } from '../../src/lib/rabbitmq';
import { CommentService } from '../../src/services/comment.service';
import { reportingEventSchema } from '../../../reporting-service/src/events/reporting-events.schema';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import {
  closeTestQueueHandle,
  createTemporaryTestQueue,
  waitForQueueMessage,
  type TestRabbitMqHandle,
} from '../helpers/rabbitmq';

describe('Transactional outbox publisher (integration)', () => {
  useIntegrationLifecycle();

  const originalExchange = config.RABBITMQ_EXCHANGE;
  let testExchange = '';
  let amqpHandle: TestRabbitMqHandle | null = null;

  beforeAll(async () => {
    testExchange = `comment.events.test.${randomUUID().slice(0, 8)}`;
    config.RABBITMQ_EXCHANGE = testExchange;
  });

  beforeEach(async () => {
    await closeEventPublisher();
    amqpHandle = await createTemporaryTestQueue(testExchange, 'comment.#');
  });

  afterAll(async () => {
    await closeTestQueueHandle(amqpHandle);
    await closeEventPublisher();
    config.RABBITMQ_EXCHANGE = originalExchange;
  });

  it('publishes persisted comment events with envelope, broker properties, and Reporting compatibility', async () => {
    const authorId = randomUUID();
    const mediaId = randomUUID();
    const service = new CommentService({
      targetClient: {
        validateTarget: async () => ({
          targetType: 'MEDIA',
          targetId: mediaId,
          ownerId: authorId,
          status: 'READY',
        }),
      },
    });

    const created = await service.createComment({
      authorId,
      bearerToken: 'token',
      targetType: 'MEDIA',
      targetId: mediaId,
      parentId: null,
      content: 'Nice shot',
      context: { correlationId: 'req-outbox-1' },
    });

    await service.deleteComment({
      commentId: created.commentId,
      callerId: authorId,
      bearerToken: 'token',
      context: { correlationId: 'req-outbox-2' },
    });

    const dispatcher = new OutboxDispatcher({
      settings: { batchSize: 10 },
    });
    const cycle = await dispatcher.runOnce();
    expect(cycle.claimed).toBe(2);
    expect(cycle.published).toBe(2);

    const msgCreated = await waitForQueueMessage(amqpHandle!);
    const msgDeleted = await waitForQueueMessage(amqpHandle!);

    const parsedCreated = JSON.parse(msgCreated.content.toString('utf8')) as Record<string, unknown>;
    const parsedDeleted = JSON.parse(msgDeleted.content.toString('utf8')) as Record<string, unknown>;

    expect(parsedCreated.eventType).toBe('comment.created');
    expect(parsedCreated.service).toBe('comment-service');
    expect(parsedCreated.correlationId).toBe('req-outbox-1');
    expect(msgCreated.properties.appId).toBe('comment-service');
    expect(msgCreated.properties.messageId).toBe(parsedCreated.eventId);

    // Reporting Service compatibility
    expect(reportingEventSchema.safeParse(parsedCreated).success).toBe(true);
    expect(reportingEventSchema.safeParse(parsedDeleted).success).toBe(true);

    const rows = await prisma.commentOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(rows.every((row) => row.status === 'PUBLISHED' && row.publishedAt !== null)).toBe(true);
  });

  it('retries transient broker failures, quarantines permanent errors, and runs bounded retention cleanup', async () => {
    const now = new Date('2026-12-22T12:00:00.000Z');
    let clockNow = new Date('2026-12-22T12:00:00.000Z');

    // 1. Failing publisher -> retry -> FAILED quarantine
    const transientEventId = randomUUID();
    await prisma.commentOutboxEvent.create({
      data: {
        eventId: transientEventId,
        eventType: 'comment.created',
        eventVersion: 1,
        occurredAt: now,
        nextAttemptAt: now,
        payload: {
          commentId: randomUUID(),
          authorId: randomUUID(),
          targetType: 'ALBUM',
          targetId: randomUUID(),
          createdAt: now.toISOString(),
        },
      },
    });

    const failingPublisher: OutboxEventPublisher = {
      ensureConnected: async () => undefined,
      publish: async () => {
        throw new Error('amqp://user:secret@rabbitmq:5672 broker nack');
      },
    };

    const dispatcher = new OutboxDispatcher({
      publisher: failingPublisher,
      clock: () => clockNow,
      random: () => 0,
      settings: { maxAttempts: 2, retryBaseMs: 1000, retryMaxMs: 5000 },
    });

    const first = await dispatcher.runOnce();
    expect(first.retried).toBe(1);
    const afterRetry = await prisma.commentOutboxEvent.findUniqueOrThrow({
      where: { eventId: transientEventId },
    });
    expect(afterRetry.status).toBe('PENDING');
    expect(afterRetry.lastError).not.toContain('secret');

    clockNow = new Date(clockNow.getTime() + 10_000);
    const second = await dispatcher.runOnce();
    expect(second.failed).toBe(1);

    const quarantined = await prisma.commentOutboxEvent.findUniqueOrThrow({
      where: { eventId: transientEventId },
    });
    expect(quarantined.status).toBe('FAILED');

    // 2. Retention cleanup respects wall-clock budget and resumes on next cycle
    const oldPublishedAt = new Date('2026-12-01T00:00:00.000Z');
    for (let index = 0; index < 3; index += 1) {
      await prisma.commentOutboxEvent.create({
        data: {
          eventId: randomUUID(),
          eventType: 'comment.created',
          eventVersion: 1,
          occurredAt: oldPublishedAt,
          publishedAt: oldPublishedAt,
          status: 'PUBLISHED',
          payload: {
            commentId: randomUUID(),
            authorId: randomUUID(),
            targetType: 'ALBUM',
            targetId: randomUUID(),
            createdAt: oldPublishedAt.toISOString(),
          },
        },
      });
    }

    let deleteCalls = 0;
    let cleanupTime = new Date('2026-12-22T12:00:00.000Z');
    const budgetedDispatcher = new OutboxDispatcher({
      publisher: { ensureConnected: async () => undefined, publish: async () => undefined },
      clock: () => cleanupTime,
      settings: {
        batchSize: 1,
        cleanupBudgetMs: 500,
        cleanupMaxBatches: 10,
        retentionDays: 7,
      },
      repository: {
        ...outboxRepository,
        deletePublishedBefore: async (cutoff, batchSize) => {
          deleteCalls += 1;
          const deleted = await outboxRepository.deletePublishedBefore(cutoff, batchSize);
          // Exhaust wall-clock budget after the first batch
          cleanupTime = new Date(cleanupTime.getTime() + 1000);
          return deleted;
        },
      },
    });

    const interruptedCycle = await budgetedDispatcher.runOnce();
    expect(interruptedCycle.cleaned).toBe(1);
    expect(deleteCalls).toBe(1);

    // Because cleanup was interrupted, the next cycle retries immediately without waiting 1 hour
    cleanupTime = new Date(cleanupTime.getTime() + 100);
    const resumedDispatcher = new OutboxDispatcher({
      publisher: { ensureConnected: async () => undefined, publish: async () => undefined },
      clock: () => cleanupTime,
      settings: { batchSize: 10, cleanupBudgetMs: 10_000, retentionDays: 7 },
    });
    const completedCycle = await resumedDispatcher.runOnce();
    expect(completedCycle.cleaned).toBe(2);
  });
});

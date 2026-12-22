import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { outboxEventRepository } from '../../src/repositories/outbox.repository';
import { shareRepository } from '../../src/repositories/share.repository';
import { SharingService } from '../../src/services/sharing.service';
import {
  TargetServiceClient,
  targetServiceClient,
} from '../../src/services/target.client';
import { TargetEventsService } from '../../src/services/target-events.service';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';
import { TargetServicesStub } from '../helpers/target-stub';

useIntegrationLifecycle();

describe('Transactional rollback integration tests', () => {
  const stub = new TargetServicesStub();

  beforeAll(async () => {
    await stub.start();
  });

  beforeEach(() => {
    stub.reset();
    const stubClient = new TargetServiceClient({
      albumBaseUrl: stub.albumBaseUrl,
      albumTimeoutMs: 2_000,
      mediaBaseUrl: stub.mediaBaseUrl,
      mediaTimeoutMs: 2_000,
    });
    vi.spyOn(targetServiceClient, 'validateTarget').mockImplementation((input) =>
      stubClient.validateTarget(input),
    );
  });

  afterAll(async () => {
    await stub.stop();
  });

  it('rolls back share creation completely when outbox enqueue throws', async () => {
    const ownerId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const service = new SharingService({
      outbox: {
        enqueue: vi.fn().mockRejectedValue(new Error('Simulated outbox failure')),
      },
    });

    await expect(
      service.createShare(
        ownerId,
        {
          resourceType: 'ALBUM',
          resourceId: albumId,
          permission: 'VIEW',
          isPublic: true,
        },
        { bearerToken: 'token' },
      ),
    ).rejects.toThrow('Simulated outbox failure');

    expect(await prisma.share.count()).toBe(0);
    expect(await prisma.sharingOutboxEvent.count()).toBe(0);
  });

  it('rolls back share update and revocation completely when outbox enqueue fails', async () => {
    const ownerId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const realService = new SharingService();
    const created = await realService.createShare(
      ownerId,
      {
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: true,
      },
      { bearerToken: 'token' },
    );

    const failingOutboxService = new SharingService({
      outbox: {
        enqueue: vi.fn().mockRejectedValue(new Error('Simulated outbox failure')),
      },
    });

    await expect(
      failingOutboxService.updateShare(ownerId, created.id, { permission: 'EDIT' }),
    ).rejects.toThrow('Simulated outbox failure');

    await expect(
      failingOutboxService.revokeShare(ownerId, created.id),
    ).rejects.toThrow('Simulated outbox failure');

    const stored = await prisma.share.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.permission).toBe('VIEW');
    expect(stored.revokedAt).toBeNull();
    expect(await prisma.sharingOutboxEvent.count()).toBe(1);
    void outboxEventRepository;
  });

  it('rolls back processed_target_events if target share revocation fails', async () => {
    const albumId = randomUUID();
    const ownerId = randomUUID();

    const failingEventsService = new TargetEventsService({
      shares: {
        lockResource: shareRepository.lockResource,
        revokeAllForResource: vi.fn().mockRejectedValue(new Error('Simulated DB failure')),
      },
    });

    const decision = await failingEventsService.ingestEvent(
      buildAlbumDeletedEventBuffer({ albumId, ownerId }),
      'ALBUM',
      0,
      5,
    );
    expect(decision).toEqual({ action: 'retry', reasonCode: 'TARGET_CLEANUP_DB_ERROR' });
    expect(await prisma.processedTargetEvent.count()).toBe(0);
  });
});

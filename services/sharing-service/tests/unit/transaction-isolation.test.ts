import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { SharingService, type TransactionRunner } from '../../src/services/sharing.service';
import { TargetEventsService } from '../../src/services/target-events.service';
import { hashShareToken } from '../../src/utils/permissions';
import { buildAlbumDeletedEventBuffer } from '../helpers/target-events';

function makeShareRow(overrides: Record<string, unknown> = {}) {
  const now = new Date('2026-12-22T12:00:00.000Z');
  return {
    id: randomUUID(),
    resourceType: 'ALBUM' as const,
    resourceId: randomUUID(),
    ownerId: randomUUID(),
    recipientUserId: randomUUID(),
    permission: 'VIEW' as const,
    isPublic: false,
    tokenHash: null,
    expiresAt: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Explicit READ COMMITTED transaction isolation', () => {
  it('passes ReadCommitted isolation on createShare, updateShare, revokeShare, resolvePublicShare, and checkAccess', async () => {
    const ownerId = randomUUID();
    const recipientUserId = randomUUID();
    const resourceId = randomUUID();
    const shareRow = makeShareRow({ ownerId, recipientUserId, resourceId });
    const rawToken = 'public-token-0123456789abcdef0123456789';
    const publicShareRow = makeShareRow({
      ownerId,
      recipientUserId: null,
      resourceId,
      isPublic: true,
      tokenHash: hashShareToken(rawToken),
    });

    const observedOptions: Array<{ isolationLevel?: Prisma.TransactionIsolationLevel } | undefined> = [];
    const transact: TransactionRunner = async (callback, options) => {
      observedOptions.push(options);
      return callback({} as Prisma.TransactionClient);
    };

    const service = new SharingService({
      shares: {
        lockResource: vi.fn().mockResolvedValue(undefined),
        create: vi.fn().mockResolvedValue(shareRow),
        findById: vi.fn().mockResolvedValue(shareRow),
        findByIdForUpdate: vi.fn().mockResolvedValue(shareRow),
        findByTokenHash: vi
          .fn()
          .mockResolvedValueOnce(publicShareRow)
          .mockResolvedValueOnce(null),
        findActiveUserGrant: vi.fn().mockResolvedValue(shareRow),
        findNonRevokedUserGrant: vi.fn().mockResolvedValue(null),
        listOutgoing: vi.fn(),
        listIncoming: vi.fn(),
        updateGrant: vi.fn().mockResolvedValue({ ...shareRow, permission: 'EDIT' }),
        revoke: vi.fn().mockResolvedValue({ ...shareRow, revokedAt: new Date() }),
        recordAccessAudit: vi.fn().mockResolvedValue(undefined),
      },
      processedEvents: {
        hasDeletionTombstone: vi.fn().mockResolvedValue(false),
      },
      outbox: {
        enqueue: vi.fn().mockResolvedValue(undefined),
      },
      targetClient: {
        validateTarget: vi.fn().mockResolvedValue({
          resourceType: 'ALBUM',
          resourceId,
          ownerId,
        }),
      },
      transact,
      clock: () => new Date('2026-12-22T12:00:00.000Z'),
    });

    await service.createShare(
      ownerId,
      {
        resourceType: 'ALBUM',
        resourceId,
        permission: 'VIEW',
        isPublic: false,
        recipientUserId,
      },
      { bearerToken: 'token' },
    );

    await service.updateShare(ownerId, shareRow.id, { permission: 'EDIT' });
    await service.revokeShare(ownerId, shareRow.id);
    await service.resolvePublicShare({ shareToken: rawToken });
    await service.checkAccess(recipientUserId, {
      resourceType: 'ALBUM',
      resourceId,
      requiredPermission: 'VIEW',
    });

    expect(observedOptions).toHaveLength(5);
    for (const option of observedOptions) {
      expect(option?.isolationLevel).toBe('ReadCommitted');
    }
  });

  it('passes ReadCommitted isolation on TargetEventsService.ingestEvent', async () => {
    const observedOptions: Array<{ isolationLevel?: Prisma.TransactionIsolationLevel } | undefined> = [];
    const transact: TransactionRunner = async (callback, options) => {
      observedOptions.push(options);
      return callback({} as Prisma.TransactionClient);
    };

    const targetService = new TargetEventsService({
      shares: {
        lockResource: vi.fn().mockResolvedValue(undefined),
        revokeAllForResource: vi.fn().mockResolvedValue([randomUUID()]),
      },
      processedEvents: {
        record: vi.fn().mockResolvedValue(true),
      },
      outbox: {
        enqueue: vi.fn().mockResolvedValue(undefined),
      },
      transact,
    });

    const decision = await targetService.ingestEvent(
      buildAlbumDeletedEventBuffer(),
      'ALBUM',
      0,
      5,
    );

    expect(decision).toEqual({ action: 'ack', outcome: 'applied' });
    expect(observedOptions).toEqual([{ isolationLevel: 'ReadCommitted' }]);
  });
});

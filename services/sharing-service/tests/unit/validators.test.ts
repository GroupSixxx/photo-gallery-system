import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  accessCheckBodySchema,
  createShareBodySchema,
  listSharesQuerySchema,
  resolvePublicShareBodySchema,
  shareIdParamsSchema,
  updateShareBodySchema,
} from '../../src/validators/sharing.validators';

describe('Sharing Zod validators', () => {
  it('canonicalizes uppercase UUIDs to lowercase across params and bodies', () => {
    const shareId = randomUUID().toUpperCase();
    const resourceId = randomUUID().toUpperCase();
    const recipientUserId = randomUUID().toUpperCase();

    expect(shareIdParamsSchema.parse({ shareId })).toEqual({
      shareId: shareId.toLowerCase(),
    });

    const created = createShareBodySchema.parse({
      resourceType: 'ALBUM',
      resourceId,
      permission: 'COMMENT',
      isPublic: false,
      recipientUserId,
    });
    expect(created.resourceId).toBe(resourceId.toLowerCase());
    expect(created.recipientUserId).toBe(recipientUserId.toLowerCase());

    const check = accessCheckBodySchema.parse({
      resourceType: 'MEDIA',
      resourceId,
    });
    expect(check.resourceId).toBe(resourceId.toLowerCase());
    expect(check.requiredPermission).toBe('VIEW');
  });

  it('rejects unknown fields such as spoofed ownerId or actorUserId', () => {
    const result = createShareBodySchema.safeParse({
      resourceType: 'ALBUM',
      resourceId: randomUUID(),
      permission: 'VIEW',
      isPublic: true,
      ownerId: randomUUID(),
    });
    expect(result.success).toBe(false);

    const checkResult = accessCheckBodySchema.safeParse({
      resourceType: 'ALBUM',
      resourceId: randomUUID(),
      requiredPermission: 'VIEW',
      userId: randomUUID(),
    });
    expect(checkResult.success).toBe(false);
  });

  it('enforces user vs public share target constraints', () => {
    expect(
      createShareBodySchema.safeParse({
        resourceType: 'ALBUM',
        resourceId: randomUUID(),
        permission: 'VIEW',
        isPublic: false,
      }).success,
    ).toBe(false);

    expect(
      createShareBodySchema.safeParse({
        resourceType: 'ALBUM',
        resourceId: randomUUID(),
        permission: 'VIEW',
        isPublic: true,
        recipientUserId: randomUUID(),
      }).success,
    ).toBe(false);

    expect(
      createShareBodySchema.safeParse({
        resourceType: 'MEDIA',
        resourceId: randomUUID(),
        permission: 'EDIT',
        isPublic: true,
        expiresAt: '2028-01-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
  });

  it('requires at least one mutable field in PATCH update body', () => {
    expect(updateShareBodySchema.safeParse({}).success).toBe(false);
    expect(updateShareBodySchema.safeParse({ expiresAt: null }).success).toBe(true);
    expect(updateShareBodySchema.safeParse({ permission: 'EDIT' }).success).toBe(true);
  });

  it('requires resourceType when filtering list or resolving by resourceId', () => {
    expect(
      listSharesQuerySchema.safeParse({ resourceId: randomUUID() }).success,
    ).toBe(false);

    expect(
      resolvePublicShareBodySchema.safeParse({
        shareToken: 'valid-opaque-token-123456',
        resourceId: randomUUID(),
      }).success,
    ).toBe(false);

    const defaults = listSharesQuerySchema.parse({});
    expect(defaults).toEqual({
      status: 'active',
      page: 1,
      pageSize: 20,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
  });

  it('accepts email recipients, normalizes them, and rejects mixed or missing recipient identifiers', () => {
    const resourceId = randomUUID();
    const parsed = createShareBodySchema.parse({
      resourceType: 'MEDIA',
      resourceId,
      permission: 'COMMENT',
      isPublic: false,
      recipientEmail: '  Friend@Example.COM ',
    });
    expect(parsed.recipientEmail).toBe('friend@example.com');
    expect(parsed.recipientUserId).toBeUndefined();

    expect(
      createShareBodySchema.safeParse({
        resourceType: 'MEDIA',
        resourceId,
        permission: 'VIEW',
        isPublic: false,
        recipientEmail: 'friend@example.com',
        recipientUserId: randomUUID(),
      }).success,
    ).toBe(false);

    expect(
      createShareBodySchema.safeParse({
        resourceType: 'MEDIA',
        resourceId,
        permission: 'VIEW',
        isPublic: false,
        recipientEmail: 'not-an-email',
      }).success,
    ).toBe(false);

    expect(
      createShareBodySchema.safeParse({
        resourceType: 'MEDIA',
        resourceId,
        permission: 'VIEW',
        isPublic: true,
        recipientEmail: 'friend@example.com',
      }).success,
    ).toBe(false);
  });
});

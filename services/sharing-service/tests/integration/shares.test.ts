import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { shareRepository } from '../../src/repositories/share.repository';
import { AuthServiceClient, authServiceClient } from '../../src/services/auth.client';
import {
  TargetServiceClient,
  targetServiceClient,
} from '../../src/services/target.client';
import { hashShareToken } from '../../src/utils/permissions';
import {
  signExpiredTestAccessToken,
  signTestAccessToken,
} from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { TargetServicesStub } from '../helpers/target-stub';

useIntegrationLifecycle();

describe('Sharing API integration tests', () => {
  const app = createApp();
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
    const authClient = new AuthServiceClient({
      baseUrl: stub.authBaseUrl,
      timeoutMs: 2_000,
      internalServiceToken: 'test-internal-service-token-32-chars-min',
    });
    vi.spyOn(authServiceClient, 'lookupByEmail').mockImplementation((input) =>
      authClient.lookupByEmail(input),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await stub.stop();
  });

  it('requires authentication for share management and rejects spoofed payload fields', async () => {
    await request(app).get('/api/v1/sharing/shares').expect(401);

    const expiredToken = signExpiredTestAccessToken();
    const expiredRes = await request(app)
      .get('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);
    expect(expiredRes.body.error.code).toBe('TOKEN_EXPIRED');

    const token = signTestAccessToken();
    const spoofedRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${token}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: randomUUID(),
        permission: 'VIEW',
        isPublic: true,
        ownerId: randomUUID(),
      })
      .expect(400);
    expect(spoofedRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates user shares, blocks duplicates and self-shares, and separates outgoing/incoming views', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const strangerId = randomUUID();
    const albumId = randomUUID();

    stub.allowAlbum(albumId, ownerId);

    const ownerToken = signTestAccessToken({ sub: ownerId });
    const recipientToken = signTestAccessToken({ sub: recipientId });
    const strangerToken = signTestAccessToken({ sub: strangerId });

    // Non-owner cannot share another user's album
    await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: false,
        recipientUserId: recipientId,
      })
      .expect(403);

    // Owner cannot share resource with themselves
    await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'EDIT',
        isPublic: false,
        recipientUserId: ownerId,
      })
      .expect(409);

    // Create user share (uppercase UUIDs should canonicalize cleanly)
    const createRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId.toUpperCase(),
        permission: 'COMMENT',
        isPublic: false,
        recipientUserId: recipientId.toUpperCase(),
      })
      .expect(201);

    const share = createRes.body.data;
    expect(share.resourceId).toBe(albumId);
    expect(share.ownerId).toBe(ownerId);
    expect(share.recipientUserId).toBe(recipientId);
    expect(share.permission).toBe('COMMENT');
    expect(share.isPublic).toBe(false);
    expect(share.status).toBe('active');
    expect(share.shareToken).toBeUndefined();
    expect(share.tokenHash).toBeUndefined();

    // Duplicate active user share rejected with 409 CONFLICT
    await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: false,
        recipientUserId: recipientId,
      })
      .expect(409);

    // Outgoing & incoming listings
    const outgoing = await request(app)
      .get('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(outgoing.body.data).toHaveLength(1);
    expect(outgoing.body.meta.total).toBe(1);

    const incoming = await request(app)
      .get('/api/v1/sharing/shares/incoming')
      .set('Authorization', `Bearer ${recipientToken}`)
      .expect(200);
    expect(incoming.body.data).toHaveLength(1);
    expect(incoming.body.data[0].id).toBe(share.id);

    // Stranger cannot view or update the share
    await request(app)
      .get(`/api/v1/sharing/shares/${share.id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);

    // Recipient can inspect share, but cannot elevate or revoke it
    await request(app)
      .get(`/api/v1/sharing/shares/${share.id}`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .expect(200);
    await request(app)
      .patch(`/api/v1/sharing/shares/${share.id}`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .send({ permission: 'EDIT' })
      .expect(403);
    await request(app)
      .delete(`/api/v1/sharing/shares/${share.id}`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .expect(403);

    const outbox = await prisma.sharingOutboxEvent.findMany();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.eventType).toBe('sharing.created');
  });

  it('resolves recipient emails through Auth Service, persists recipientEmail, and rejects unknown or duplicate-identifier payloads', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);
    stub.allowEmail('friend@example.com', recipientId);

    const ownerToken = signTestAccessToken({ sub: ownerId });

    const createdRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'COMMENT',
        isPublic: false,
        recipientEmail: '  Friend@Example.COM ',
      })
      .expect(201);

    expect(createdRes.body.data).toMatchObject({
      recipientUserId: recipientId,
      recipientEmail: 'friend@example.com',
    });

    const stored = await prisma.share.findUniqueOrThrow({ where: { id: createdRes.body.data.id } });
    expect(stored.recipientUserId).toBe(recipientId);
    expect(stored.recipientEmail).toBe('friend@example.com');

    const outgoing = await request(app)
      .get('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(outgoing.body.data[0]).toMatchObject({
      recipientUserId: recipientId,
      recipientEmail: 'friend@example.com',
    });

    const unknownEmail = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: false,
        recipientEmail: 'missing@example.com',
      })
      .expect(404);
    expect(unknownEmail.body.error.code).toBe('NOT_FOUND');

    const bothRecipients = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: false,
        recipientEmail: 'friend@example.com',
        recipientUserId: recipientId,
      })
      .expect(400);
    expect(bothRecipients.body.error.code).toBe('VALIDATION_ERROR');

    stub.allowEmail('owner@example.com', ownerId);
    const selfEmail = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'VIEW',
        isPublic: false,
        recipientEmail: 'owner@example.com',
      })
      .expect(409);
    expect(selfEmail.body.error.code).toBe('CONFLICT');
  });

  it('creates public link storing only SHA-256 hash, audits resolutions cleanly, updates, and revokes', async () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    stub.allowMedia(mediaId, ownerId);
    const ownerToken = signTestAccessToken({ sub: ownerId });

    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const createRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'MEDIA',
        resourceId: mediaId,
        permission: 'VIEW',
        isPublic: true,
        expiresAt: futureIso,
      })
      .expect(201);

    const created = createRes.body.data;
    expect(typeof created.shareToken).toBe('string');
    expect(created.shareToken.length).toBeGreaterThanOrEqual(32);

    const stored = await prisma.share.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.tokenHash).toBe(hashShareToken(created.shareToken));
    expect(stored.tokenHash).not.toBe(created.shareToken);

    // Resolve public token anonymously -> persists allowed audit without storing raw token
    const resolveRes = await request(app)
      .post('/api/v1/sharing/public/resolve')
      .send({ shareToken: created.shareToken })
      .expect(200);
    expect(resolveRes.body.data).toMatchObject({
      shareId: created.id,
      resourceType: 'MEDIA',
      resourceId: mediaId,
      ownerId,
      permission: 'VIEW',
      isPublic: true,
    });

    const allowedAudits = await prisma.shareAccessAudit.findMany({ where: { shareId: created.id } });
    expect(allowedAudits).toHaveLength(1);
    expect(allowedAudits[0]).toMatchObject({
      shareId: created.id,
      grantedBy: 'PUBLIC_LINK',
      allowed: true,
      permissionGranted: 'VIEW',
      requiredPermission: 'VIEW',
    });

    // Failure of audit persistence must reject and never return resolved share
    const auditSpy = vi
      .spyOn(shareRepository, 'recordAccessAudit')
      .mockRejectedValueOnce(new Error('audit write failed'));
    const failedAuditRes = await request(app)
      .post('/api/v1/sharing/public/resolve')
      .send({ shareToken: created.shareToken });
    expect(failedAuditRes.status).toBe(500);
    auditSpy.mockRestore();

    // Update permission to COMMENT and clear expiration
    const patchRes = await request(app)
      .patch(`/api/v1/sharing/shares/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ permission: 'COMMENT', expiresAt: null })
      .expect(200);
    expect(patchRes.body.data.permission).toBe('COMMENT');
    expect(patchRes.body.data.expiresAt).toBeNull();

    // Revoke share (idempotent second DELETE returns 200 without duplicate outbox event)
    const revokeRes = await request(app)
      .delete(`/api/v1/sharing/shares/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(revokeRes.body.data.status).toBe('revoked');

    await request(app)
      .delete(`/api/v1/sharing/shares/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    // Revoked public link is no longer resolvable and records a denied audit
    await request(app)
      .post('/api/v1/sharing/public/resolve')
      .send({ shareToken: created.shareToken })
      .expect(404);

    const auditsAfterRevoke = await prisma.shareAccessAudit.findMany({
      where: { shareId: created.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(auditsAfterRevoke).toHaveLength(2);
    expect(auditsAfterRevoke[1]).toMatchObject({
      allowed: false,
      grantedBy: null,
      permissionGranted: null,
    });

    await request(app)
      .patch(`/api/v1/sharing/shares/${created.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ permission: 'EDIT' })
      .expect(409);

    const outbox = await prisma.sharingOutboxEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(outbox.map((e) => e.eventType)).toEqual([
      'sharing.created',
      'sharing.updated',
      'sharing.revoked',
    ]);
  });

  it('enforces permission hierarchy, ShareGrantSource.BOTH, expiration, and audits in access-checks', async () => {
    const ownerId = randomUUID();
    const userId = randomUUID();
    const albumId = randomUUID();
    const expiredAlbumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);
    stub.allowAlbum(expiredAlbumId, ownerId);

    const ownerToken = signTestAccessToken({ sub: ownerId });
    const userToken = signTestAccessToken({ sub: userId });

    // Grant COMMENT directly to userId on albumId
    await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'COMMENT',
        isPublic: false,
        recipientUserId: userId,
      })
      .expect(201);

    // Grant EDIT via public token on the same album
    const publicShareRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'EDIT',
        isPublic: true,
      })
      .expect(201);
    const publicToken = publicShareRes.body.data.shareToken as string;

    // User alone satisfies VIEW and COMMENT, but not EDIT
    const viewCheck = await request(app)
      .post('/api/v1/sharing/access-checks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ resourceType: 'ALBUM', resourceId: albumId, requiredPermission: 'VIEW' })
      .expect(200);
    expect(viewCheck.body.data).toMatchObject({
      allowed: true,
      effectivePermission: 'COMMENT',
      grantedBy: 'USER_SHARE',
    });

    const deniedEditCheck = await request(app)
      .post('/api/v1/sharing/access-checks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ resourceType: 'ALBUM', resourceId: albumId, requiredPermission: 'EDIT' })
      .expect(200);
    expect(deniedEditCheck.body.data).toMatchObject({
      allowed: false,
      effectivePermission: 'COMMENT',
      grantedBy: null,
      reason: 'INSUFFICIENT_PERMISSION',
    });

    // Combined user (COMMENT) + public (EDIT) when requiring COMMENT -> BOTH satisfy -> grantedBy='BOTH'
    const bothCommentCheck = await request(app)
      .post('/api/v1/sharing/access-checks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        requiredPermission: 'COMMENT',
        shareToken: publicToken,
      })
      .expect(200);
    expect(bothCommentCheck.body.data).toMatchObject({
      allowed: true,
      effectivePermission: 'EDIT',
      grantedBy: 'BOTH',
    });

    // Combined user (COMMENT) + public (EDIT) when requiring EDIT -> only PUBLIC_LINK satisfies
    const combinedEditCheck = await request(app)
      .post('/api/v1/sharing/access-checks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        requiredPermission: 'EDIT',
        shareToken: publicToken,
      })
      .expect(200);
    expect(combinedEditCheck.body.data).toMatchObject({
      allowed: true,
      effectivePermission: 'EDIT',
      grantedBy: 'PUBLIC_LINK',
    });

    // Expired public share denies resolution (403 SHARE_EXPIRED) and access-check (SHARE_EXPIRED)
    const expiredToken = 'expired-public-token-0123456789abcdef';
    const expiredPublicShare = await prisma.share.create({
      data: {
        id: randomUUID(),
        resourceType: 'ALBUM',
        resourceId: expiredAlbumId,
        ownerId,
        recipientUserId: null,
        permission: 'VIEW',
        isPublic: true,
        tokenHash: hashShareToken(expiredToken),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const expiredResolve = await request(app)
      .post('/api/v1/sharing/public/resolve')
      .send({ shareToken: expiredToken })
      .expect(403);
    expect(expiredResolve.body.error.code).toBe('SHARE_EXPIRED');

    const expiredCheck = await request(app)
      .post('/api/v1/sharing/access-checks')
      .send({
        resourceType: 'ALBUM',
        resourceId: expiredAlbumId,
        requiredPermission: 'VIEW',
        shareToken: expiredToken,
      })
      .expect(200);
    expect(expiredCheck.body.data).toMatchObject({
      allowed: false,
      effectivePermission: null,
      reason: 'SHARE_EXPIRED',
    });

    const resolvedAudits = await prisma.shareAccessAudit.findMany({
      where: { shareId: expiredPublicShare.id },
    });
    expect(resolvedAudits).toHaveLength(1);
    expect(resolvedAudits[0]?.allowed).toBe(false);

    const audits = await prisma.shareAccessAudit.findMany();
    expect(audits).toHaveLength(6);
  });

  it('recreates an expired user share atomically while preserving history and emitting revocation/creation events', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    stub.allowAlbum(albumId, ownerId);

    const ownerToken = signTestAccessToken({ sub: ownerId });
    const recipientToken = signTestAccessToken({ sub: recipientId });

    const expiredShareId = randomUUID();
    await prisma.share.create({
      data: {
        id: expiredShareId,
        resourceType: 'ALBUM',
        resourceId: albumId,
        ownerId,
        recipientUserId: recipientId,
        permission: 'VIEW',
        isPublic: false,
        tokenHash: null,
        expiresAt: new Date(Date.now() - 120_000),
      },
    });

    // Recreate share for the same recipient and album -> must succeed (201)
    const recreateRes = await request(app)
      .post('/api/v1/sharing/shares')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        resourceType: 'ALBUM',
        resourceId: albumId,
        permission: 'EDIT',
        isPublic: false,
        recipientUserId: recipientId,
      })
      .expect(201);

    const newShare = recreateRes.body.data;
    expect(newShare.id).not.toBe(expiredShareId);
    expect(newShare.permission).toBe('EDIT');
    expect(newShare.status).toBe('active');

    // Old share is preserved as revoked history
    const oldShare = await prisma.share.findUniqueOrThrow({ where: { id: expiredShareId } });
    expect(oldShare.revokedAt).not.toBeNull();

    // Outbox contains sharing.revoked (for superseded grant) + sharing.created (for new grant)
    const outbox = await prisma.sharingOutboxEvent.findMany({ orderBy: { sequence: 'asc' } });
    expect(outbox.map((e) => e.eventType)).toEqual(['sharing.revoked', 'sharing.created']);
    expect((outbox[0]?.payload as { shareId: string }).shareId).toBe(expiredShareId);
    expect((outbox[1]?.payload as { shareId: string }).shareId).toBe(newShare.id);

    // Recipient access check now grants EDIT
    const check = await request(app)
      .post('/api/v1/sharing/access-checks')
      .set('Authorization', `Bearer ${recipientToken}`)
      .send({ resourceType: 'ALBUM', resourceId: albumId, requiredPermission: 'EDIT' })
      .expect(200);
    expect(check.body.data).toMatchObject({
      allowed: true,
      effectivePermission: 'EDIT',
      shareId: newShare.id,
      grantedBy: 'USER_SHARE',
    });
  });

  it('supports active, expired, revoked, and all status filters on outgoing/incoming listings and PATCH on expired shares', async () => {
    const ownerId = randomUUID();
    const recipientId = randomUUID();
    const albumActive = randomUUID();
    const albumExpired = randomUUID();
    const albumRevoked = randomUUID();

    const ownerToken = signTestAccessToken({ sub: ownerId });
    const recipientToken = signTestAccessToken({ sub: recipientId });

    const now = Date.now();
    await prisma.share.createMany({
      data: [
        {
          id: randomUUID(),
          resourceType: 'ALBUM',
          resourceId: albumActive,
          ownerId,
          recipientUserId: recipientId,
          permission: 'VIEW',
          isPublic: false,
          expiresAt: new Date(now + 3_600_000),
        },
        {
          id: albumExpired,
          resourceType: 'ALBUM',
          resourceId: albumExpired,
          ownerId,
          recipientUserId: recipientId,
          permission: 'COMMENT',
          isPublic: false,
          expiresAt: new Date(now - 60_000),
        },
        {
          id: randomUUID(),
          resourceType: 'ALBUM',
          resourceId: albumRevoked,
          ownerId,
          recipientUserId: recipientId,
          permission: 'EDIT',
          isPublic: false,
          revokedAt: new Date(now - 30_000),
        },
      ],
    });

    for (const [status, expectedCount, expectedStatus] of [
      ['active', 1, 'active'],
      ['expired', 1, 'expired'],
      ['revoked', 1, 'revoked'],
      ['all', 3, undefined],
    ] as const) {
      const outRes = await request(app)
        .get(`/api/v1/sharing/shares?status=${status}`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(200);
      expect(outRes.body.data).toHaveLength(expectedCount);
      if (expectedStatus) {
        expect(outRes.body.data[0].status).toBe(expectedStatus);
      }

      const inRes = await request(app)
        .get(`/api/v1/sharing/shares/incoming?status=${status}`)
        .set('Authorization', `Bearer ${recipientToken}`)
        .expect(200);
      expect(inRes.body.data).toHaveLength(expectedCount);
    }

    // PATCH changing only permission on an already-expired share keeps status='expired'
    const patchPermOnly = await request(app)
      .patch(`/api/v1/sharing/shares/${albumExpired}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ permission: 'EDIT' })
      .expect(200);
    expect(patchPermOnly.body.data.permission).toBe('EDIT');
    expect(patchPermOnly.body.data.status).toBe('expired');

    // PATCH extending expiresAt into the future reactivates the share
    const futureIso = new Date(now + 7_200_000).toISOString();
    const patchExtend = await request(app)
      .patch(`/api/v1/sharing/shares/${albumExpired}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ expiresAt: futureIso })
      .expect(200);
    expect(patchExtend.body.data.status).toBe('active');
  });
});

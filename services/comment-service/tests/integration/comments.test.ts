import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { createApp } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { signExpiredTestAccessToken, signTestAccessToken } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';
import { TargetServicesStub } from '../helpers/target-stub';

describe('Comment REST API (integration)', () => {
  useIntegrationLifecycle();

  const stub = new TargetServicesStub();
  const app = createApp();
  const originalAlbumUrl = config.ALBUM_SERVICE_URL;
  const originalMediaUrl = config.MEDIA_SERVICE_URL;

  beforeAll(async () => {
    await stub.start();
    config.ALBUM_SERVICE_URL = stub.albumBaseUrl;
    config.MEDIA_SERVICE_URL = stub.mediaBaseUrl;
  });

  beforeEach(() => {
    stub.reset();
  });

  afterAll(async () => {
    config.ALBUM_SERVICE_URL = originalAlbumUrl;
    config.MEDIA_SERVICE_URL = originalMediaUrl;
    await stub.stop();
  });

  it('requires valid JWT authentication and derives authorId strictly from verified sub claim', async () => {
    const albumId = randomUUID();

    const missing = await request(app)
      .post('/api/v1/comments')
      .send({ targetType: 'ALBUM', targetId: albumId, content: 'Hello' });
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHENTICATED');

    const expired = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${signExpiredTestAccessToken()}`)
      .send({ targetType: 'ALBUM', targetId: albumId, content: 'Hello' });
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('TOKEN_EXPIRED');

    const authorId = randomUUID();
    const token = signTestAccessToken({ sub: authorId });
    const rejectedSpoof = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetType: 'ALBUM',
        targetId: albumId,
        content: 'Hello',
        authorId: randomUUID(),
      });
    expect(rejectedSpoof.status).toBe(400);
    expect(rejectedSpoof.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('creates, lists, retrieves, updates, and soft-deletes comments and replies with outbox events', async () => {
    const ownerId = randomUUID();
    const commenterId = randomUUID();
    const albumId = randomUUID();
    const mediaId = randomUUID();

    stub.allowAlbum(albumId, ownerId);
    stub.allowMedia(mediaId, ownerId, 'READY');

    const commenterToken = signTestAccessToken({ sub: commenterId });

    // Create top-level comment on ALBUM
    const createdAlbumComment = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${commenterToken}`)
      .send({ targetType: 'ALBUM', targetId: albumId, content: '  Nice album!  ' });

    expect(createdAlbumComment.status).toBe(201);
    expect(createdAlbumComment.body.data).toMatchObject({
      targetType: 'ALBUM',
      targetId: albumId,
      authorId: commenterId,
      parentId: null,
      content: 'Nice album!',
    });

    // Verify Bearer JWT and generated X-Request-Id were forwarded to Album Service
    expect(stub.requests[0]?.path).toBe(`/api/v1/albums/${albumId}`);
    expect(stub.requests[0]?.authorization).toBe(`Bearer ${commenterToken}`);
    expect(stub.requests[0]?.requestId).toBe(createdAlbumComment.headers['x-request-id']);

    // Create comment and nested reply on MEDIA
    const parentRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${commenterToken}`)
      .send({ targetType: 'MEDIA', targetId: mediaId, content: 'Great framing' });
    expect(parentRes.status).toBe(201);
    const parentCommentId = parentRes.body.data.commentId as string;

    const ownerToken = signTestAccessToken({ sub: ownerId });
    const replyRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        targetType: 'MEDIA',
        targetId: mediaId,
        parentId: parentCommentId,
        content: 'Thank you!',
      });
    expect(replyRes.status).toBe(201);
    expect(replyRes.body.data.parentId).toBe(parentCommentId);
    expect(replyRes.body.data.authorId).toBe(ownerId);

    // Cross-target reply must be rejected
    const crossTargetReply = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        targetType: 'ALBUM',
        targetId: albumId,
        parentId: parentCommentId,
        content: 'Wrong target parent',
      });
    expect(crossTargetReply.status).toBe(404);
    expect(crossTargetReply.body.error.code).toBe('NOT_FOUND');

    // List all comments vs topLevelOnly vs parentId filter
    const allMedia = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId}&sortBy=createdAt&sortOrder=asc`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(allMedia.status).toBe(200);
    expect(allMedia.body.data).toHaveLength(2);
    expect(allMedia.body.meta.total).toBe(2);

    const topLevel = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId}&topLevelOnly=true`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(topLevel.status).toBe(200);
    expect(topLevel.body.data).toHaveLength(1);
    expect(topLevel.body.data[0].commentId).toBe(parentCommentId);

    const repliesOnly = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId}&parentId=${parentCommentId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(repliesOnly.status).toBe(200);
    expect(repliesOnly.body.data).toHaveLength(1);
    expect(repliesOnly.body.data[0].commentId).toBe(replyRes.body.data.commentId);

    // Get single comment
    const fetched = await request(app)
      .get(`/api/v1/comments/${parentCommentId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.commentId).toBe(parentCommentId);

    // Update comment: no-op does not emit extra event; real change emits comment.updated
    const noopUpdate = await request(app)
      .patch(`/api/v1/comments/${parentCommentId}`)
      .set('Authorization', `Bearer ${commenterToken}`)
      .send({ content: 'Great framing' });
    expect(noopUpdate.status).toBe(200);

    const updated = await request(app)
      .patch(`/api/v1/comments/${parentCommentId}`)
      .set('Authorization', `Bearer ${commenterToken}`)
      .send({ content: 'Updated framing comment' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.content).toBe('Updated framing comment');

    // Delete parent comment recursively soft-deletes parent and child reply, emitting comment.deleted for both
    const deleted = await request(app)
      .delete(`/api/v1/comments/${parentCommentId}`)
      .set('Authorization', `Bearer ${commenterToken}`);
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app)
      .get(`/api/v1/comments/${parentCommentId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(afterDelete.status).toBe(404);

    const remainingMediaComments = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(remainingMediaComments.status).toBe(200);
    expect(remainingMediaComments.body.data).toHaveLength(0);

    const outboxRows = await prisma.commentOutboxEvent.findMany({
      orderBy: { sequence: 'asc' },
    });
    expect(outboxRows.map((row) => row.eventType)).toEqual([
      'comment.created',
      'comment.created',
      'comment.created',
      'comment.updated',
      'comment.deleted',
      'comment.deleted',
    ]);
    // Verify comment text is omitted from outbox event payloads
    for (const row of outboxRows) {
      expect(row.payload).not.toHaveProperty('content');
    }
  });

  it('enforces comment author ownership on update and delete even when caller can view target', async () => {
    const authorId = randomUUID();
    const otherUserId = randomUUID();
    const mediaId = randomUUID();
    stub.allowMedia(mediaId, otherUserId, 'READY');

    const created = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${signTestAccessToken({ sub: authorId })}`)
      .send({ targetType: 'MEDIA', targetId: mediaId, content: 'Author only' });
    expect(created.status).toBe(201);
    const commentId = created.body.data.commentId as string;

    const otherToken = signTestAccessToken({ sub: otherUserId });
    const updateDenied = await request(app)
      .patch(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ content: 'Tampered' });
    expect(updateDenied.status).toBe(403);
    expect(updateDenied.body.error.code).toBe('FORBIDDEN');

    const deleteDenied = await request(app)
      .delete(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(deleteDenied.status).toBe(403);
    expect(deleteDenied.body.error.code).toBe('FORBIDDEN');
  });

  it('maps missing, forbidden, failed, and unavailable targets safely', async () => {
    const userId = randomUUID();
    const token = signTestAccessToken({ sub: userId });

    const missingAlbum = randomUUID();
    const resMissingAlbum = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({ targetType: 'ALBUM', targetId: missingAlbum, content: 'Missing' });
    expect(resMissingAlbum.status).toBe(404);
    expect(resMissingAlbum.body.error.code).toBe('ALBUM_NOT_FOUND');

    const missingMedia = randomUUID();
    const resMissingMedia = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({ targetType: 'MEDIA', targetId: missingMedia, content: 'Missing' });
    expect(resMissingMedia.status).toBe(404);
    expect(resMissingMedia.body.error.code).toBe('MEDIA_NOT_FOUND');

    const forbiddenMedia = randomUUID();
    stub.setMediaResponse(forbiddenMedia, { status: 403, body: {} });
    const resForbidden = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({ targetType: 'MEDIA', targetId: forbiddenMedia, content: 'Forbidden' });
    expect(resForbidden.status).toBe(403);
    expect(resForbidden.body.error.code).toBe('FORBIDDEN');

    const failedMedia = randomUUID();
    stub.allowMedia(failedMedia, userId, 'FAILED');
    const resFailed = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({ targetType: 'MEDIA', targetId: failedMedia, content: 'Failed media' });
    expect(resFailed.status).toBe(409);
    expect(resFailed.body.error.code).toBe('CONFLICT');

    const unavailableMedia = randomUUID();
    stub.setMediaResponse(unavailableMedia, { status: 503, body: {} });
    const resUnavailable = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({ targetType: 'MEDIA', targetId: unavailableMedia, content: 'Unavailable' });
    expect(resUnavailable.status).toBe(503);
    expect(resUnavailable.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('normalizes uppercase album and media target IDs when upstream returns canonical lowercase UUIDs', async () => {
    const ownerId = randomUUID().toLowerCase();
    const albumId = randomUUID().toLowerCase();
    const mediaId = randomUUID().toLowerCase();
    const token = signTestAccessToken({ sub: ownerId });

    stub.allowAlbum(albumId, ownerId);
    stub.allowMedia(mediaId, ownerId, 'READY');

    const createAlbumRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetType: 'ALBUM',
        targetId: albumId.toUpperCase(),
        content: 'Uppercase album target UUID',
      });
    expect(createAlbumRes.status).toBe(201);
    expect(createAlbumRes.body.data.targetId).toBe(albumId);

    const createMediaRes = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetType: 'MEDIA',
        targetId: mediaId.toUpperCase(),
        content: 'Uppercase media target UUID',
      });
    expect(createMediaRes.status).toBe(201);
    expect(createMediaRes.body.data.targetId).toBe(mediaId);

    const listMediaRes = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId.toUpperCase()}`)
      .set('Authorization', `Bearer ${token}`);
    expect(listMediaRes.status).toBe(200);
    expect(listMediaRes.body.data).toHaveLength(1);
    expect(listMediaRes.body.data[0].targetId).toBe(mediaId);
  });

  it('forwards X-Share-Token and X-Share-Album-Id when validating shared media comments across all endpoints', async () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    const albumId = randomUUID();
    const token = signTestAccessToken({ sub: ownerId });
    const shareToken = 'share-album-token-1234567890';
    stub.allowMedia(mediaId, ownerId, 'READY');

    const created = await request(app)
      .post('/api/v1/comments')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Share-Token', shareToken)
      .set('X-Share-Album-Id', albumId)
      .send({ targetType: 'MEDIA', targetId: mediaId, content: 'Shared album photo' });
    expect(created.status).toBe(201);
    const commentId = created.body.data.commentId as string;
    expect(stub.requests[0]).toMatchObject({
      path: `/api/v1/media-items/${mediaId}`,
      shareToken,
      shareAlbumId: albumId,
    });

    const listed = await request(app)
      .get(`/api/v1/comments?targetType=MEDIA&targetId=${mediaId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Share-Token', shareToken)
      .set('X-Share-Album-Id', albumId);
    expect(listed.status).toBe(200);
    expect(stub.requests[1]).toMatchObject({ shareToken, shareAlbumId: albumId });

    const updated = await request(app)
      .patch(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Share-Token', shareToken)
      .set('X-Share-Album-Id', albumId)
      .send({ content: 'Updated shared album photo comment' });
    expect(updated.status).toBe(200);
    expect(stub.requests[2]).toMatchObject({ shareToken, shareAlbumId: albumId });

    const deleted = await request(app)
      .delete(`/api/v1/comments/${commentId}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Share-Token', shareToken)
      .set('X-Share-Album-Id', albumId);
    expect(deleted.status).toBe(204);
    expect(stub.requests[3]).toMatchObject({ shareToken, shareAlbumId: albumId });
  });
});

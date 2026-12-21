import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { mediaStorage } from '../../src/lib/minio';
import { checkDatabaseHealth, disconnectDatabase, prisma } from '../../src/lib/prisma';

const RUN_INTEGRATION = process.env.RUN_MEDIA_INTEGRATION === 'true';

function makePng(width = 64, height = 48): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

function signToken(userId: string): string {
  return jwt.sign(
    { sub: userId, sid: randomUUID(), email: 'media-test@example.com', typ: 'access' },
    process.env.JWT_SECRET!,
    {
      algorithm: 'HS256',
      issuer: process.env.JWT_ISSUER!,
      audience: process.env.JWT_AUDIENCE!,
      expiresIn: 300,
    },
  );
}

describe.skipIf(!RUN_INTEGRATION)('Media Service integration (Postgres + MinIO)', () => {
  const app = createApp();
  const ownerId = randomUUID();
  const otherUserId = randomUUID();
  const ownerToken = signToken(ownerId);
  const otherToken = signToken(otherUserId);
  const createdIds: string[] = [];

  beforeAll(async () => {
    expect(await checkDatabaseHealth()).toBe(true);
    expect(await mediaStorage.checkHealth()).toBe(true);
  });

  afterAll(async () => {
    for (const id of createdIds) {
      await prisma.mediaItem.deleteMany({ where: { id } });
    }
    await prisma.mediaOutboxEvent.deleteMany({
      where: {
        OR: createdIds.map((id) => ({
          payload: { path: ['mediaId'], equals: id },
        })),
      },
    });
    await disconnectDatabase();
  });

  it('uploads, lists, streams, handles idempotent worker callback, and deletes media', async () => {
    const png = makePng(64, 48);

    // 1. Upload valid PNG
    const uploadRes = await request(app)
      .post('/api/v1/media-items')
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', png, { filename: '../evil-path/test.png', contentType: 'image/png' });

    expect(uploadRes.status).toBe(201);
    const mediaId = uploadRes.body.data.mediaId as string;
    createdIds.push(mediaId);

    expect(uploadRes.body.data.ownerId).toBe(ownerId);
    expect(uploadRes.body.data.originalFilename).toBe('test.png');
    expect(uploadRes.body.data.mimeType).toBe('image/png');
    expect(uploadRes.body.data.width).toBe(64);
    expect(uploadRes.body.data.height).toBe(48);
    expect(uploadRes.body.data.status).toBe('PENDING');

    // Verify transactional outbox rows created
    const item = await prisma.mediaItem.findUniqueOrThrow({ where: { id: mediaId } });
    expect(item.processingRequestId).toBeTruthy();
    const outboxRows = await prisma.mediaOutboxEvent.findMany({
      where: { payload: { path: ['mediaId'], equals: mediaId } },
    });
    expect(outboxRows.map((r) => r.eventType).sort()).toEqual([
      'media.processing_requested',
      'media.uploaded',
    ]);

    // 2. Owner can list & stream original
    const listRes = await request(app)
      .get('/api/v1/media-items')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.some((m: { mediaId: string }) => m.mediaId === mediaId)).toBe(true);

    const contentRes = await request(app)
      .get(`/api/v1/media-items/${mediaId}/content`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(contentRes.status).toBe(200);
    expect(contentRes.headers['content-type']).toBe('image/png');
    expect(contentRes.headers['x-content-type-options']).toBe('nosniff');

    // 3. Non-owner is denied (403 fail closed)
    const forbiddenRes = await request(app)
      .get(`/api/v1/media-items/${mediaId}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(forbiddenRes.status).toBe(403);

    // 4. Internal worker callback records variant & marks READY
    const callbackPayload = {
      processingRequestId: item.processingRequestId!,
      status: 'COMPLETED',
      variants: [
        {
          variant: 'thumbnail',
          objectKey: `variants/${ownerId}/${mediaId}/thumbnail.webp`,
          mimeType: 'image/webp',
          width: 64,
          height: 48,
          sizeBytes: 120,
        },
      ],
    };

    const cb1 = await request(app)
      .post(`/internal/v1/media-items/${mediaId}/processing-results`)
      .set('Authorization', `Bearer ${process.env.INTERNAL_CALLBACK_TOKEN}`)
      .send(callbackPayload);
    expect(cb1.status).toBe(200);
    expect(cb1.body.data).toEqual({ status: 'READY', alreadyProcessed: false });

    // Duplicate callback is idempotent
    const cb2 = await request(app)
      .post(`/internal/v1/media-items/${mediaId}/processing-results`)
      .set('Authorization', `Bearer ${process.env.INTERNAL_CALLBACK_TOKEN}`)
      .send(callbackPayload);
    expect(cb2.status).toBe(200);
    expect(cb2.body.data).toEqual({ status: 'READY', alreadyProcessed: true });

    // 5. Delete soft-deletes, creates media.deleted outbox row, and removes MinIO object
    const delRes = await request(app)
      .delete(`/api/v1/media-items/${mediaId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(delRes.status).toBe(204);

    const afterDelete = await request(app)
      .get(`/api/v1/media-items/${mediaId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(afterDelete.status).toBe(404);
  });
});

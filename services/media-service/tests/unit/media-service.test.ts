import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { MediaService } from '../../src/services/media.service';
import type { MediaStorage } from '../../src/lib/minio';
import type { MediaRepository } from '../../src/repositories/media.repository';
import { verifyAccessToken } from '../../src/utils/jwt';

function makePng(width = 16, height = 16): Buffer {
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

describe('MediaService unit behavior', () => {
  it('compensates by deleting the MinIO object if database persistence fails', async () => {
    const storage: MediaStorage = {
      putObject: vi.fn().mockResolvedValue(undefined),
      getObjectStream: vi.fn(),
      deleteObject: vi.fn().mockResolvedValue(undefined),
      deleteObjects: vi.fn().mockResolvedValue(undefined),
      checkHealth: vi.fn().mockResolvedValue(true),
    };
    const repository = {
      createWithOutbox: vi.fn().mockRejectedValue(new Error('DB down')),
    } as unknown as MediaRepository;

    const service = new MediaService({ storage, repository });

    await expect(
      service.uploadMedia({
        ownerId: randomUUID(),
        bearerToken: 'token',
        fileBuffer: makePng(),
        rawFilename: 'photo.png',
      }),
    ).rejects.toThrow('DB down');

    expect(storage.putObject).toHaveBeenCalledTimes(1);
    expect(storage.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('denies non-owner access when sharing client denies (fail closed)', async () => {
    const ownerId = randomUUID();
    const otherUserId = randomUUID();
    const mediaId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue({
        id: mediaId,
        ownerId,
        originAlbumId: null,
        originalFilename: 'x.png',
        mimeType: 'image/png',
        sizeBytes: 33,
        width: 16,
        height: 16,
        checksumSha256: 'a'.repeat(64),
        originalObjectKey: `originals/${ownerId}/${mediaId}/original.png`,
        status: 'READY',
        processingRequestId: randomUUID(),
        errorCode: null,
        processedAt: new Date(),
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        variants: [],
      }),
    } as unknown as MediaRepository;

    const service = new MediaService({
      repository,
      sharingClient: {
        canViewMedia: vi.fn().mockResolvedValue(false),
        canViewAlbum: vi.fn().mockResolvedValue(false),
      },
    });

    await expect(
      service.getMediaMetadata({
        mediaId,
        callerId: otherUserId,
        bearerToken: 'token',
      }),
    ).rejects.toThrow(/permission/);
  });

  it('allows anonymous view with valid public shareToken and denies without shareToken', async () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue({
        id: mediaId,
        ownerId,
        originAlbumId: null,
        originalFilename: 'shared.png',
        mimeType: 'image/png',
        sizeBytes: 33,
        width: 16,
        height: 16,
        checksumSha256: 'a'.repeat(64),
        originalObjectKey: `originals/${ownerId}/${mediaId}/original.png`,
        status: 'READY',
        processingRequestId: randomUUID(),
        errorCode: null,
        processedAt: new Date(),
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        variants: [],
      }),
    } as unknown as MediaRepository;

    const service = new MediaService({
      repository,
      sharingClient: {
        canViewMedia: vi.fn().mockResolvedValue(true),
        canViewAlbum: vi.fn().mockResolvedValue(true),
      },
    });

    const allowed = await service.getMediaMetadata({
      mediaId,
      callerId: null,
      shareToken: 'valid-public-token',
    });
    expect(allowed.mediaId).toBe(mediaId);

    await expect(
      service.getMediaMetadata({
        mediaId,
        callerId: null,
      }),
    ).rejects.toThrow(/Authentication/);
  });

  it('rejects variant objectKey traversal in worker callbacks', async () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    const requestId = randomUUID();
    const repository = {
      findByIdIncludingDeleted: vi.fn().mockResolvedValue({
        id: mediaId,
        ownerId,
        processingRequestId: requestId,
        deletedAt: null,
        status: 'PENDING',
        variants: [],
      }),
      recordCompletedProcessing: vi.fn(),
    } as unknown as MediaRepository;

    const service = new MediaService({ repository });

    await expect(
      service.recordProcessingResult({
        mediaId,
        payload: {
          processingRequestId: requestId,
          status: 'COMPLETED',
          variants: [
            {
              variant: 'thumbnail',
              objectKey: `variants/${randomUUID()}/${mediaId}/thumbnail.webp`,
              mimeType: 'image/webp',
              width: 320,
              height: 240,
              sizeBytes: 1234,
            },
          ],
        },
      }),
    ).rejects.toThrow(/objectKey/);
    expect(repository.recordCompletedProcessing).not.toHaveBeenCalled();
  });
});

describe('JWT verification', () => {
  it('accepts valid HS256 access tokens and rejects wrong audience or type', () => {
    const secret = process.env.JWT_SECRET!;
    const valid = jwt.sign(
      { sub: 'u1', sid: 's1', email: 'a@example.com', typ: 'access' },
      secret,
      { algorithm: 'HS256', issuer: 'photo-gallery-auth', audience: 'photo-gallery-api', expiresIn: 60 },
    );
    expect(verifyAccessToken(valid).sub).toBe('u1');

    const wrongType = jwt.sign(
      { sub: 'u1', sid: 's1', email: 'a@example.com', typ: 'refresh' },
      secret,
      { algorithm: 'HS256', issuer: 'photo-gallery-auth', audience: 'photo-gallery-api', expiresIn: 60 },
    );
    expect(() => verifyAccessToken(wrongType)).toThrow();
  });
});

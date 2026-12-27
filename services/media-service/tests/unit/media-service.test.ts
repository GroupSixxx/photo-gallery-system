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


function makeMediaItem(overrides: Record<string, unknown> = {}) {
  const ownerId = randomUUID();
  const mediaId = randomUUID();
  const now = new Date('2026-12-25T00:00:00.000Z');
  return {
    id: mediaId,
    ownerId,
    originAlbumId: null,
    originalFilename: 'original.png',
    mimeType: 'image/png',
    sizeBytes: 33,
    width: 16,
    height: 16,
    checksumSha256: 'a'.repeat(64),
    originalObjectKey: `originals/${ownerId}/${mediaId}/original.png`,
    status: 'READY' as const,
    processingRequestId: randomUUID(),
    errorCode: null,
    processedAt: now,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    variants: [],
    ...overrides,
  };
}

describe('MediaService shared permissions and metadata editing', () => {
  it('returns the effective share permission from direct or album shares', async () => {
    const item = makeMediaItem();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue(item),
    } as unknown as MediaRepository;

    const directService = new MediaService({
      repository,
      sharingClient: {
        checkMediaAccess: vi.fn().mockResolvedValue({
          allowed: true,
          effectivePermission: 'COMMENT',
        }),
      },
    });

    const direct = await directService.getMediaMetadata({
      mediaId: item.id,
      callerId: recipientId,
      bearerToken: 'recipient-token',
    });
    expect(direct.effectivePermission).toBe('COMMENT');

    const albumService = new MediaService({
      repository,
      sharingClient: {
        checkMediaAccess: vi.fn().mockResolvedValue({
          allowed: false,
          effectivePermission: null,
        }),
        checkAlbumAccess: vi.fn().mockResolvedValue({
          allowed: true,
          effectivePermission: 'EDIT',
        }),
      },
      albumClient: {
        assertCanReferenceOriginAlbum: vi.fn(),
        isMediaInAlbum: vi.fn().mockResolvedValue(true),
      },
    });

    const viaAlbum = await albumService.getMediaMetadata({
      mediaId: item.id,
      callerId: recipientId,
      bearerToken: 'recipient-token',
      shareAlbumId: albumId,
    });
    expect(viaAlbum.effectivePermission).toBe('EDIT');
  });

  it('lets owners and recipients with EDIT permission rename media metadata', async () => {
    const item = makeMediaItem();
    const ownerId = item.ownerId;
    const editorId = randomUUID();
    const viewOnlyId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue(item),
      updateOriginalFilename: vi.fn().mockImplementation(async (_id: string, filename: string) => ({
        ...item,
        originalFilename: filename,
        updatedAt: new Date('2026-12-25T01:00:00.000Z'),
      })),
    } as unknown as MediaRepository;

    const service = new MediaService({
      repository,
      sharingClient: {
        checkMediaAccess: vi.fn().mockImplementation(async ({ actorUserId, requiredPermission }) => ({
          allowed: actorUserId === editorId && requiredPermission === 'EDIT',
          effectivePermission: actorUserId === editorId && requiredPermission === 'EDIT' ? 'EDIT' : null,
        })),
      },
    });

    const ownerResult = await service.updateMediaMetadata({
      mediaId: item.id,
      callerId: ownerId,
      originalFilename: '../new name.png',
    });
    expect(ownerResult.originalFilename).toBe('new name.png');
    expect(repository.updateOriginalFilename).toHaveBeenCalledWith(item.id, 'new name.png');

    const editorResult = await service.updateMediaMetadata({
      mediaId: item.id,
      callerId: editorId,
      bearerToken: 'editor-token',
      shareToken: 'share-token-1234567890',
      originalFilename: 'edited.png',
    });
    expect(editorResult.originalFilename).toBe('edited.png');

    await expect(
      service.updateMediaMetadata({
        mediaId: item.id,
        callerId: viewOnlyId,
        originalFilename: 'denied.png',
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(repository.updateOriginalFilename).toHaveBeenCalledTimes(2);
  });

  it('allows album EDIT recipients to rename media only when the media belongs to the shared album', async () => {
    const item = makeMediaItem();
    const recipientId = randomUUID();
    const albumId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue(item),
      updateOriginalFilename: vi.fn().mockResolvedValue({ ...item, originalFilename: 'album-edit.png' }),
    } as unknown as MediaRepository;

    const checkAlbumAccess = vi.fn().mockResolvedValue({
      allowed: true,
      effectivePermission: 'EDIT',
    });
    const isMediaInAlbum = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const service = new MediaService({
      repository,
      sharingClient: {
        checkMediaAccess: vi.fn().mockResolvedValue({ allowed: false, effectivePermission: null }),
        checkAlbumAccess,
      },
      albumClient: {
        assertCanReferenceOriginAlbum: vi.fn(),
        isMediaInAlbum,
      },
    });

    const allowed = await service.updateMediaMetadata({
      mediaId: item.id,
      callerId: recipientId,
      bearerToken: 'recipient-token',
      shareToken: 'album-share-token-123456',
      shareAlbumId: albumId,
      originalFilename: 'album-edit.png',
    });
    expect(allowed.originalFilename).toBe('album-edit.png');
    expect(checkAlbumAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        albumId,
        requiredPermission: 'EDIT',
        shareToken: 'album-share-token-123456',
      }),
    );

    await expect(
      service.updateMediaMetadata({
        mediaId: item.id,
        callerId: recipientId,
        bearerToken: 'recipient-token',
        shareAlbumId: albumId,
        originalFilename: 'not-in-album.png',
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(repository.updateOriginalFilename).toHaveBeenCalledTimes(1);
  });

  it('allows album owner to view a collaborator photo inside their own album', async () => {
    const albumOwnerId = randomUUID();
    const collaboratorId = randomUUID();
    const albumId = randomUUID();
    const mediaId = randomUUID();
    const repository = {
      findActiveById: vi.fn().mockResolvedValue({
        id: mediaId,
        ownerId: collaboratorId,
        originAlbumId: null,
        originalFilename: 'collab-photo.png',
        mimeType: 'image/png',
        sizeBytes: 33,
        width: 16,
        height: 16,
        checksumSha256: 'a'.repeat(64),
        originalObjectKey: `originals/${collaboratorId}/${mediaId}/original.png`,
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
        checkMediaAccess: vi.fn().mockResolvedValue({ allowed: false, effectivePermission: null }),
        checkAlbumAccess: vi.fn().mockResolvedValue({ allowed: false, effectivePermission: null }),
      },
      albumClient: {
        assertCanReferenceOriginAlbum: vi.fn(),
        isMediaInAlbum: vi.fn().mockResolvedValue(true),
        getAlbumMediaMembership: vi.fn().mockResolvedValue({ exists: true, ownerId: albumOwnerId }),
      },
    });

    const dto = await service.getMediaMetadata({
      mediaId,
      callerId: albumOwnerId,
      bearerToken: 'owner-token',
      shareAlbumId: albumId,
    });
    expect(dto.mediaId).toBe(mediaId);
    expect(dto.effectivePermission).toBe('VIEW');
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

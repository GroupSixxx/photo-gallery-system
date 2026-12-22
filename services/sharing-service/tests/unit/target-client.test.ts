import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TargetServiceClient } from '../../src/services/target.client';
import { AppError } from '../../src/utils/errors';
import { TargetServicesStub } from '../helpers/target-stub';

describe('TargetServiceClient', () => {
  const stub = new TargetServicesStub();
  let client: TargetServiceClient;

  beforeAll(async () => {
    await stub.start();
    client = new TargetServiceClient({
      albumBaseUrl: stub.albumBaseUrl,
      albumTimeoutMs: 250,
      mediaBaseUrl: stub.mediaBaseUrl,
      mediaTimeoutMs: 250,
    });
  });

  beforeEach(() => {
    stub.reset();
  });

  afterAll(async () => {
    await stub.stop();
  });

  it('validates album and media targets case-insensitively and forwards Bearer + X-Request-Id', async () => {
    const albumId = randomUUID().toLowerCase();
    const mediaId = randomUUID().toLowerCase();
    const ownerId = randomUUID().toUpperCase();

    stub.allowAlbum(albumId, ownerId);
    stub.allowMedia(mediaId, ownerId);

    const albumResult = await client.validateTarget({
      resourceType: 'ALBUM',
      resourceId: albumId.toUpperCase(),
      bearerToken: 'token-123',
      requestId: 'req-abc',
    });
    expect(albumResult).toEqual({
      resourceType: 'ALBUM',
      resourceId: albumId,
      ownerId: ownerId.toLowerCase(),
    });

    const mediaResult = await client.validateTarget({
      resourceType: 'MEDIA',
      resourceId: mediaId.toUpperCase(),
      bearerToken: 'token-456',
      requestId: 'req-def',
    });
    expect(mediaResult).toEqual({
      resourceType: 'MEDIA',
      resourceId: mediaId,
      ownerId: ownerId.toLowerCase(),
    });

    expect(stub.requests[0]).toMatchObject({
      path: `/api/v1/albums/${albumId}`,
      authorization: 'Bearer token-123',
      requestId: 'req-abc',
    });
  });

  it('maps 404, 403, 5xx, mismatched target ID, and timeouts cleanly', async () => {
    const albumId = randomUUID();
    const mediaId = randomUUID();

    await expect(
      client.validateTarget({
        resourceType: 'ALBUM',
        resourceId: albumId,
        bearerToken: 't',
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: 'ALBUM_NOT_FOUND' });

    await expect(
      client.validateTarget({
        resourceType: 'MEDIA',
        resourceId: mediaId,
        bearerToken: 't',
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: 'MEDIA_NOT_FOUND' });

    stub.setAlbumResponse(albumId, { status: 403, body: { error: { code: 'FORBIDDEN' } } });
    await expect(
      client.validateTarget({
        resourceType: 'ALBUM',
        resourceId: albumId,
        bearerToken: 't',
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

    stub.setAlbumResponse(albumId, {
      status: 200,
      body: { data: { albumId: randomUUID(), ownerId: randomUUID() } },
    });
    await expect(
      client.validateTarget({
        resourceType: 'ALBUM',
        resourceId: albumId,
        bearerToken: 't',
      }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });

    stub.setMediaResponse(mediaId, {
      status: 200,
      body: { data: { mediaId, ownerId: randomUUID() } },
      delayMs: 400,
    });
    try {
      await client.validateTarget({
        resourceType: 'MEDIA',
        resourceId: mediaId,
        bearerToken: 't',
      });
      expect.fail('Expected timeout error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).statusCode).toBe(503);
      expect((error as AppError).code).toBe('SERVICE_UNAVAILABLE');
    }
  });
});

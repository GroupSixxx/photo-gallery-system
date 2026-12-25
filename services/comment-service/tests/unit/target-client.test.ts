import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TargetServiceClient } from '../../src/services/target.client';
import { AppError } from '../../src/utils/errors';

describe('TargetServiceClient', () => {
  const albumBaseUrl = 'http://album.local';
  const mediaBaseUrl = 'http://media.local';

  it('validates ALBUM targets and forwards Bearer token and X-Request-Id', async () => {
    const albumId = randomUUID();
    const ownerId = randomUUID();
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};

    const client = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async (url, init) => {
        capturedUrl = String(url);
        capturedHeaders = init?.headers as Record<string, string>;
        return new Response(JSON.stringify({ data: { albumId, ownerId } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    });

    const result = await client.validateTarget({
      targetType: 'ALBUM',
      targetId: albumId,
      bearerToken: 'tok-123',
      requestId: 'req-456',
    });

    expect(capturedUrl).toBe(`${albumBaseUrl}/api/v1/albums/${albumId}`);
    expect(capturedHeaders.Authorization).toBe('Bearer tok-123');
    expect(capturedHeaders['X-Request-Id']).toBe('req-456');
    expect(result).toEqual({ targetType: 'ALBUM', targetId: albumId, ownerId });
  });

  it('treats uppercase and lowercase forms of the same album/media UUID as identical while rejecting different UUIDs', async () => {
    const canonicalAlbumId = randomUUID().toLowerCase();
    const canonicalMediaId = randomUUID().toLowerCase();
    const canonicalOwnerId = randomUUID().toLowerCase();

    const albumClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ data: { albumId: canonicalAlbumId, ownerId: canonicalOwnerId } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });

    await expect(
      albumClient.validateTarget({
        targetType: 'ALBUM',
        targetId: canonicalAlbumId.toUpperCase(),
        bearerToken: 'tok-upper',
      }),
    ).resolves.toEqual({
      targetType: 'ALBUM',
      targetId: canonicalAlbumId,
      ownerId: canonicalOwnerId,
    });

    const mediaClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            data: { mediaId: canonicalMediaId, ownerId: canonicalOwnerId, status: 'READY' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });

    await expect(
      mediaClient.validateTarget({
        targetType: 'MEDIA',
        targetId: canonicalMediaId.toUpperCase(),
        bearerToken: 'tok-upper',
      }),
    ).resolves.toEqual({
      targetType: 'MEDIA',
      targetId: canonicalMediaId,
      ownerId: canonicalOwnerId,
      status: 'READY',
    });

    await expect(
      albumClient.validateTarget({
        targetType: 'ALBUM',
        targetId: randomUUID(),
        bearerToken: 'tok-mismatch',
      }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });

  it('maps 404 to ALBUM_NOT_FOUND or MEDIA_NOT_FOUND and 401/403 to FORBIDDEN', async () => {
    const id = randomUUID();
    const notFoundClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () => new Response('{}', { status: 404 })) as typeof fetch,
    });

    await expect(
      notFoundClient.validateTarget({ targetType: 'ALBUM', targetId: id, bearerToken: 't' }),
    ).rejects.toMatchObject({ statusCode: 404, code: 'ALBUM_NOT_FOUND' });

    await expect(
      notFoundClient.validateTarget({ targetType: 'MEDIA', targetId: id, bearerToken: 't' }),
    ).rejects.toMatchObject({ statusCode: 404, code: 'MEDIA_NOT_FOUND' });

    const forbiddenClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () => new Response('{}', { status: 403 })) as typeof fetch,
    });

    await expect(
      forbiddenClient.validateTarget({ targetType: 'MEDIA', targetId: id, bearerToken: 't' }),
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it('maps 5xx, network errors, timeouts, and mismatched responses to 503 SERVICE_UNAVAILABLE', async () => {
    const id = randomUUID();

    const serverErrClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () => new Response('{}', { status: 502 })) as typeof fetch,
    });
    await expect(
      serverErrClient.validateTarget({ targetType: 'MEDIA', targetId: id, bearerToken: 't' }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });

    const mismatchClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async () =>
        new Response(
          JSON.stringify({ data: { mediaId: randomUUID(), ownerId: randomUUID(), status: 'READY' } }),
          { status: 200 },
        )) as typeof fetch,
    });
    await expect(
      mismatchClient.validateTarget({ targetType: 'MEDIA', targetId: id, bearerToken: 't' }),
    ).rejects.toBeInstanceOf(AppError);

    const slowBodyClient = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      mediaTimeoutMs: 50,
      fetchFn: (async (_url, init) =>
        ({
          status: 200,
          ok: true,
          json: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              });
            }),
        }) as unknown as Response) as typeof fetch,
    });

    await expect(
      slowBodyClient.validateTarget({ targetType: 'MEDIA', targetId: id, bearerToken: 't' }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });

  it('forwards share token and shared album context headers to owning services', async () => {
    const mediaId = randomUUID();
    const ownerId = randomUUID();
    const albumId = randomUUID();
    let capturedHeaders: Record<string, string> = {};

    const client = new TargetServiceClient({
      albumBaseUrl,
      mediaBaseUrl,
      fetchFn: (async (_url, init) => {
        capturedHeaders = init?.headers as Record<string, string>;
        return new Response(
          JSON.stringify({
            data: { mediaId, ownerId, status: 'READY' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    await client.validateTarget({
      targetType: 'MEDIA',
      targetId: mediaId,
      bearerToken: 'tok-123',
      shareToken: 'share-token-1234567890',
      shareAlbumId: albumId,
      requestId: 'req-789',
    });

    expect(capturedHeaders['X-Share-Token']).toBe('share-token-1234567890');
    expect(capturedHeaders['X-Share-Album-Id']).toBe(albumId);
    expect(capturedHeaders.Authorization).toBe('Bearer tok-123');
  });
});

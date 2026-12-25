import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../../src/config';
import { commentPermissionClient } from '../../src/services/sharing.client';

interface CapturedCall {
  url: string;
  body: Record<string, unknown>;
  authorization: string | undefined;
}

function mockFetch(responses: Array<{ status: number; body: unknown }>): CapturedCall[] {
  const calls: CapturedCall[] = [];
  let index = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({
        url: String(url),
        body: payload,
        authorization: (init?.headers as Record<string, string>)?.Authorization,
      });
      const response = responses[index++] ?? { status: 500, body: {} };
      return {
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
        json: async () => response.body,
      } as Response;
    }),
  );
  return calls;
}

describe('commentPermissionClient', () => {
  const originalSharingUrl = config.SHARING_SERVICE_URL;

  afterEach(() => {
    config.SHARING_SERVICE_URL = originalSharingUrl;
    vi.unstubAllGlobals();
  });

  it('checks COMMENT permission directly for the comment target', async () => {
    config.SHARING_SERVICE_URL = 'http://sharing.local';
    const mediaId = randomUUID();
    const calls = mockFetch([{ status: 200, body: { data: { allowed: true } } }]);

    const allowed = await commentPermissionClient.canComment({
      targetType: 'MEDIA',
      targetId: mediaId,
      bearerToken: 'bearer-123',
      shareToken: 'share-token-1234567890',
    });

    expect(allowed).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://sharing.local/api/v1/sharing/access-checks');
    expect(calls[0]?.authorization).toBe('Bearer bearer-123');
    expect(calls[0]?.body).toMatchObject({
      resourceType: 'MEDIA',
      resourceId: mediaId,
      requiredPermission: 'COMMENT',
      shareToken: 'share-token-1234567890',
    });
  });

  it('falls back to the shared album COMMENT grant for media reached through an album', async () => {
    config.SHARING_SERVICE_URL = 'http://sharing.local';
    const mediaId = randomUUID();
    const albumId = randomUUID();
    const calls = mockFetch([
      { status: 200, body: { data: { allowed: false } } },
      { status: 200, body: { data: { allowed: true } } },
    ]);

    const allowed = await commentPermissionClient.canComment({
      targetType: 'MEDIA',
      targetId: mediaId,
      bearerToken: 'bearer-123',
      shareToken: 'album-share-token-12345',
      shareAlbumId: albumId,
    });

    expect(allowed).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toMatchObject({
      resourceType: 'ALBUM',
      resourceId: albumId,
      requiredPermission: 'COMMENT',
      shareToken: 'album-share-token-12345',
    });
  });

  it('fails closed when sharing service is unavailable or rejects the request', async () => {
    const mediaId = randomUUID();
    config.SHARING_SERVICE_URL = undefined;
    expect(
      await commentPermissionClient.canComment({
        targetType: 'MEDIA',
        targetId: mediaId,
        bearerToken: 'bearer-123',
      }),
    ).toBe(false);

    config.SHARING_SERVICE_URL = 'http://sharing.local';
    mockFetch([{ status: 403, body: {} }]);
    expect(
      await commentPermissionClient.canComment({
        targetType: 'ALBUM',
        targetId: randomUUID(),
        bearerToken: 'bearer-123',
      }),
    ).toBe(false);
  });
});

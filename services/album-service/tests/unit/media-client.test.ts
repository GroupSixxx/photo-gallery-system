import { describe, expect, it, vi } from 'vitest';
import { MediaServiceClient } from '../../src/services/media.client';
import { AppError } from '../../src/utils/errors';

const MEDIA_ID = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const OWNER_ID = '0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function successBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    data: {
      mediaId: MEDIA_ID,
      ownerId: OWNER_ID,
      status: 'READY',
      ...overrides,
    },
  };
}

async function expectAppError(
  promise: Promise<unknown>,
  statusCode: number,
  code: string,
): Promise<void> {
  let thrown: unknown;
  try {
    await promise;
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(AppError);
  expect((thrown as AppError).statusCode).toBe(statusCode);
  expect((thrown as AppError).code).toBe(code);
}

describe('MediaServiceClient', () => {
  it('forwards Authorization and X-Request-Id and allows PENDING/PROCESSING/READY', async () => {
    for (const status of ['PENDING', 'PROCESSING', 'READY'] as const) {
      const fetchFn = vi.fn(
        async (_input: string | URL | Request, _init?: RequestInit) =>
          jsonResponse(successBody({ status })),
      );
      const client = new MediaServiceClient({
        baseUrl: 'http://media.internal:4004/base',
        timeoutMs: 1000,
        fetchFn,
      });

      const result = await client.getMediaItem({
        mediaId: MEDIA_ID,
        bearerToken: 'user-token',
        requestId: 'req-123',
      });

      expect(result).toEqual({ mediaId: MEDIA_ID, ownerId: OWNER_ID, status });
      expect(fetchFn).toHaveBeenCalledTimes(1);
      const [url, init] = fetchFn.mock.calls[0]!;
      expect(String(url)).toBe(`http://media.internal:4004/api/v1/media-items/${MEDIA_ID}`);
      expect(init).toMatchObject({
        method: 'GET',
        headers: {
          Authorization: 'Bearer user-token',
          Accept: 'application/json',
          'X-Request-Id': 'req-123',
        },
      });
    }
  });

  it('omits X-Request-Id when no request id is supplied', async () => {
    const fetchFn = vi.fn(
      async (_input: string | URL | Request, _init?: RequestInit) =>
        jsonResponse(successBody()),
    );
    const client = new MediaServiceClient({ baseUrl: 'http://media:4004', fetchFn });

    await client.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' });

    const init = fetchFn.mock.calls[0]![1];
    expect((init?.headers as Record<string, string>)['X-Request-Id']).toBeUndefined();
  });

  it('maps 404 to MEDIA_NOT_FOUND and 401/403 to FORBIDDEN', async () => {
    const notFound = new MediaServiceClient({
      baseUrl: 'http://media:4004',
      fetchFn: vi.fn(async () => jsonResponse({}, 404)),
    });
    await expectAppError(
      notFound.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
      404,
      'MEDIA_NOT_FOUND',
    );

    for (const status of [401, 403]) {
      const denied = new MediaServiceClient({
        baseUrl: 'http://media:4004',
        fetchFn: vi.fn(async () => jsonResponse({}, status)),
      });
      await expectAppError(
        denied.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
        403,
        'FORBIDDEN',
      );
    }
  });

  it('maps 5xx/429, network failures, timeouts and malformed responses to 503', async () => {
    for (const status of [429, 500, 503]) {
      const client = new MediaServiceClient({
        baseUrl: 'http://media:4004',
        fetchFn: vi.fn(async () => jsonResponse({}, status)),
      });
      await expectAppError(
        client.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
        503,
        'SERVICE_UNAVAILABLE',
      );
    }

    const networkClient = new MediaServiceClient({
      baseUrl: 'http://media:4004',
      fetchFn: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    });
    await expectAppError(
      networkClient.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
      503,
      'SERVICE_UNAVAILABLE',
    );

    const timeoutClient = new MediaServiceClient({
      baseUrl: 'http://media:4004',
      timeoutMs: 20,
      fetchFn: vi.fn(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }),
      ),
    });
    await expectAppError(
      timeoutClient.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
      503,
      'SERVICE_UNAVAILABLE',
    );

    const malformedResponses = [
      new Response('not json', { status: 200 }),
      jsonResponse({ data: { mediaId: MEDIA_ID, ownerId: OWNER_ID } }),
      jsonResponse(successBody({ status: 'UNKNOWN' })),
      jsonResponse(successBody({ mediaId: 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6e' })),
    ];
    for (const response of malformedResponses) {
      const client = new MediaServiceClient({
        baseUrl: 'http://media:4004',
        fetchFn: vi.fn(async () => response),
      });
      await expectAppError(
        client.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' }),
        503,
        'SERVICE_UNAVAILABLE',
      );
    }
  });

  it('times out while consuming a response body that never finishes', async () => {
    const fetchFn = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted');
            error.name = 'AbortError';
            controller.error(error);
          });
        },
      });
      return Promise.resolve(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });

    const client = new MediaServiceClient({
      baseUrl: 'http://media:4004',
      timeoutMs: 20,
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    const outcome = await Promise.race([
      client
        .getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'token' })
        .then(
          () => ({ kind: 'resolved' as const }),
          (error: unknown) => ({ kind: 'rejected' as const, error }),
        ),
      new Promise<{ kind: 'test-timeout' }>((resolve) => {
        setTimeout(() => resolve({ kind: 'test-timeout' }), 500);
      }),
    ]);

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind === 'rejected') {
      expect(outcome.error).toBeInstanceOf(AppError);
      expect((outcome.error as AppError).statusCode).toBe(503);
      expect((outcome.error as AppError).code).toBe('SERVICE_UNAVAILABLE');
    }
  });

  it('does not include the bearer token in errors', async () => {
    const client = new MediaServiceClient({
      baseUrl: 'http://media:4004',
      fetchFn: vi.fn(async () => jsonResponse({}, 500)),
    });
    try {
      await client.getMediaItem({ mediaId: MEDIA_ID, bearerToken: 'secret-bearer' });
    } catch (error) {
      expect(JSON.stringify(error)).not.toContain('secret-bearer');
      expect((error as Error).message).not.toContain('secret-bearer');
    }
  });
});

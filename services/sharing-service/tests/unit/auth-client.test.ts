import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AuthServiceClient } from '../../src/services/auth.client';

describe('AuthServiceClient', () => {
  const baseUrl = 'http://auth.local';
  const token = 'internal-service-token-at-least-32-chars-long';

  it('looks up users by email over the internal endpoint and normalizes the response', async () => {
    const userId = randomUUID();
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const client = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      internalServiceToken: token,
      fetchFn: (async (url, init) => {
        capturedUrl = String(url);
        capturedInit = init;
        return new Response(
          JSON.stringify({ data: { userId: userId.toUpperCase(), email: ' Friend@Example.com ' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    const result = await client.lookupByEmail({ email: 'Friend@Example.com', requestId: 'req-1' });

    expect(capturedUrl).toBe(`${baseUrl}/internal/v1/users/lookup-by-email`);
    expect(capturedInit?.method).toBe('POST');
    expect((capturedInit?.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
    expect((capturedInit?.headers as Record<string, string>)['X-Request-Id']).toBe('req-1');
    expect(capturedInit?.body).toBe(JSON.stringify({ email: 'Friend@Example.com' }));
    expect(result).toEqual({ userId: userId.toLowerCase(), email: 'friend@example.com' });
  });

  it('maps 404 to NOT_FOUND, 400 to validation, and failures to SERVICE_UNAVAILABLE', async () => {
    const notFound = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      fetchFn: (async () => new Response('{}', { status: 404 })) as typeof fetch,
    });
    await expect(notFound.lookupByEmail({ email: 'missing@example.com' })).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'No user was found with that email address.',
    });

    const badEmail = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      fetchFn: (async () => new Response('{}', { status: 400 })) as typeof fetch,
    });
    await expect(badEmail.lookupByEmail({ email: 'bad' })).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });

    const serverError = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      fetchFn: (async () => new Response('{}', { status: 503 })) as typeof fetch,
    });
    await expect(serverError.lookupByEmail({ email: 'friend@example.com' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    const networkError = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      fetchFn: (async () => {
        throw new TypeError('network down');
      }) as typeof fetch,
    });
    await expect(networkError.lookupByEmail({ email: 'friend@example.com' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    const malformed = new AuthServiceClient({
      baseUrl,
      timeoutMs: 500,
      fetchFn: (async () => new Response(JSON.stringify({ data: {} }), { status: 200 })) as typeof fetch,
    });
    await expect(malformed.lookupByEmail({ email: 'friend@example.com' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('maps aborted requests to a timeout service-unavailable error', async () => {
    const client = new AuthServiceClient({
      baseUrl,
      timeoutMs: 25,
      fetchFn: (async (_url, init) => {
        await new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        });
        return new Response('{}');
      }) as typeof fetch,
    });

    await expect(client.lookupByEmail({ email: 'friend@example.com' })).rejects.toMatchObject({
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Auth Service request timed out.',
    });
  });
});

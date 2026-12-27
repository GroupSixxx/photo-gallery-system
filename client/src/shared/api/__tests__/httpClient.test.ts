import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { httpClient, isApiError } from '@/shared/api';
import { tokenStore } from '@/shared/auth/tokenStore';
import { server } from '@/test/server';

const API = '*/api/v1';

describe('httpClient', () => {
  it('attaches the in-memory access token as a Bearer header', async () => {
    let receivedAuth: string | null = null;
    server.use(
      http.get(`${API}/probe`, ({ request }) => {
        receivedAuth = request.headers.get('authorization');
        return HttpResponse.json({ data: { ok: true } });
      }),
    );

    tokenStore.setTokens({ accessToken: 'access-123', refreshToken: 'refresh-12345678901234567890' });
    const response = await httpClient.get<{ data: { ok: boolean } }>('/probe');

    expect(receivedAuth).toBe('Bearer access-123');
    expect(response.data.ok).toBe(true);
  });

  it('normalizes backend error envelopes into ApiError', async () => {
    server.use(
      http.get(`${API}/broken`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Email is required',
              requestId: 'req-1',
            },
          },
          { status: 400 },
        ),
      ),
    );

    await expect(httpClient.get('/broken', { auth: false })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Email is required',
      requestId: 'req-1',
    });

    try {
      await httpClient.get('/broken', { auth: false });
    } catch (error) {
      expect(isApiError(error)).toBe(true);
    }
  });

  it('refreshes once on 401 and retries the original request', async () => {
    let refreshCalls = 0;
    let probeCalls = 0;
    server.use(
      http.post(`${API}/auth/refresh`, () => {
        refreshCalls += 1;
        return HttpResponse.json({
          accessToken: 'new-access',
          refreshToken: 'new-refresh-12345678901234567890',
          tokenType: 'Bearer',
          expiresIn: 900,
          accessTokenExpiresAt: '2026-12-23T00:00:00.000Z',
          refreshTokenExpiresAt: '2027-01-23T00:00:00.000Z',
        });
      }),
      http.get(`${API}/probe`, ({ request }) => {
        probeCalls += 1;
        if (request.headers.get('authorization') === 'Bearer stale-access') {
          return HttpResponse.json(
            { error: { code: 'TOKEN_EXPIRED', message: 'Access token expired.' } },
            { status: 401 },
          );
        }
        return HttpResponse.json({ data: { ok: true } });
      }),
    );

    tokenStore.setTokens({
      accessToken: 'stale-access',
      refreshToken: 'old-refresh-12345678901234567890',
    });

    const response = await httpClient.get<{ data: { ok: boolean } }>('/probe');

    expect(response.data.ok).toBe(true);
    expect(refreshCalls).toBe(1);
    expect(probeCalls).toBe(2);
    expect(tokenStore.getAccessToken()).toBe('new-access');
  });
});

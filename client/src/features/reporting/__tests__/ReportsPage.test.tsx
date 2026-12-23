import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { ReportsPage } from '../pages/ReportsPage';

describe('ReportsPage', () => {
  it('renders summary stats and activity table using limit query param', async () => {
    let seenLimit: string | null = null;
    server.use(
      http.get('*/api/v1/reports/summary', () =>
        HttpResponse.json({
          data: {
            userId: 'user-1',
            albumCount: 3,
            mediaCount: 12,
            originalStorageBytes: 2_048,
            variantStorageBytes: 1_024,
            totalStorageBytes: 3_072,
            failedProcessingCount: 0,
            commentCount: 5,
            activeShareCount: 2,
            notificationSentCount: 4,
            notificationFailCount: 0,
            updatedAt: '2026-12-21T00:00:00.000Z',
          },
        }),
      ),
      http.get('*/api/v1/reports/storage', () =>
        HttpResponse.json({
          data: {
            originalStorageBytes: 2_048,
            variantStorageBytes: 1_024,
            totalStorageBytes: 3_072,
            byMimeType: [],
            byStatus: [],
          },
        }),
      ),
      http.get('*/api/v1/reports/activity', ({ request }) => {
        seenLimit = new URL(request.url).searchParams.get('limit');
        return HttpResponse.json({
          data: [{ date: '2026-12-21', category: 'media_uploaded', count: 4 }],
          meta: { page: 1, limit: 30, total: 1, totalPages: 1 },
        });
      }),
    );

    renderWithProviders(<ReportsPage />, { route: '/reports' });

    expect(await screen.findByText('3.0 KB')).toBeInTheDocument();
    expect(await screen.findByText('2026-12-21')).toBeInTheDocument();
    expect(await screen.findByText('media uploaded')).toBeInTheDocument();
    expect(seenLimit).toBe('30');
  });

  it('shows error state when summary fails to load', async () => {
    server.use(
      http.get('*/api/v1/reports/summary', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Reporting unavailable.' } },
          { status: 500 },
        ),
      ),
      http.get('*/api/v1/reports/storage', () =>
        HttpResponse.json({
          data: {
            originalStorageBytes: 0,
            variantStorageBytes: 0,
            totalStorageBytes: 0,
            byMimeType: [],
            byStatus: [],
          },
        }),
      ),
      http.get('*/api/v1/reports/activity', () =>
        HttpResponse.json({
          data: [],
          meta: { page: 1, limit: 30, total: 0, totalPages: 0 },
        }),
      ),
    );

    renderWithProviders(<ReportsPage />, { route: '/reports' });

    expect(await screen.findByText('Unable to load summary metrics')).toBeInTheDocument();
    expect(await screen.findByText('Reporting unavailable.')).toBeInTheDocument();
  });
});

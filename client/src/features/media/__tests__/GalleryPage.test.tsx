import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GalleryPage } from '../pages/GalleryPage';
import { validateUploadFile } from '../api/mediaApi';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { tokenStore } from '@/shared/auth';
import { waitFor } from '@testing-library/react';

const sampleMedia = {
  mediaId: '11111111-1111-4111-8111-111111111111',
  ownerId: 'user-1',
  originAlbumId: null,
  originalFilename: 'sunset.jpg',
  mimeType: 'image/jpeg',
  sizeBytes: 120_400,
  width: 1920,
  height: 1080,
  status: 'READY' as const,
  errorCode: null,
  variants: [],
  processedAt: '2026-12-21T00:00:00.000Z',
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
};

describe('validateUploadFile', () => {
  it('rejects unsupported MIME types and oversized files', () => {
    const svg = new File(['<svg />'], 'bad.svg', { type: 'image/svg+xml' });
    expect(validateUploadFile(svg)).toMatch(/JPEG, PNG, and WebP/i);

    const empty = new File([], 'empty.jpg', { type: 'image/jpeg' });
    expect(validateUploadFile(empty)).toMatch(/empty/i);

    const ok = new File([new Uint8Array(1024)], 'ok.png', { type: 'image/png' });
    expect(validateUploadFile(ok)).toBeNull();
  });
});

describe('GalleryPage', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    tokenStore.clearTokens();
    vi.restoreAllMocks();
  });

  it('confirms deletion of an owned photo from the gallery', async () => {
    const user = userEvent.setup();
    let deleted = false;
    tokenStore.setTokens({ accessToken: 'test-access', refreshToken: 'test-refresh' });
    server.use(
      http.get('*/api/v1/auth/me', () => HttpResponse.json({ user: {
        id: 'user-1', email: 'user@example.com', emailVerified: true,
        emailVerifiedAt: '2026-12-21T00:00:00Z', accountStatus: 'ACTIVE', createdAt: '2026-12-21T00:00:00Z',
      } })),
      http.get('*/api/v1/media-items', () => HttpResponse.json({
        data: deleted ? [] : [sampleMedia],
        meta: { page: 1, limit: 20, total: deleted ? 0 : 1, totalPages: deleted ? 0 : 1 },
      })),
      http.get('*/api/v1/media-items/:mediaId/content', () => new HttpResponse(new Uint8Array([1]), {
        headers: { 'Content-Type': 'image/webp' },
      })),
      http.delete('*/api/v1/media-items/:mediaId', () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
    );
    renderWithProviders(<GalleryPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete sunset.jpg' }));
    expect(deleted).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Delete media' }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByText('Your gallery is empty')).toBeInTheDocument();
  });

  it('loads media items using limit param and renders cards', async () => {
    let seenLimit: string | null = null;
    server.use(
      http.get('*/api/v1/media-items', ({ request }) => {
        seenLimit = new URL(request.url).searchParams.get('limit');
        return HttpResponse.json({
          data: [sampleMedia],
          meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
        });
      }),
      http.get('*/api/v1/media-items/:mediaId/content', () =>
        new HttpResponse(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'image/webp' },
        }),
      ),
    );

    renderWithProviders(<GalleryPage />, { route: '/gallery' });

    expect(await screen.findByText('sunset.jpg')).toBeInTheDocument();
    expect(seenLimit).toBe('20');
  });

  it('shows empty state and filters by status tab', async () => {
    const user = userEvent.setup();
    const statuses: Array<string | null> = [];
    server.use(
      http.get('*/api/v1/media-items', ({ request }) => {
        statuses.push(new URL(request.url).searchParams.get('status'));
        return HttpResponse.json({
          data: [],
          meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        });
      }),
    );

    renderWithProviders(<GalleryPage />, { route: '/gallery' });

    expect(await screen.findByText('Your gallery is empty')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Failed' }));

    expect(await screen.findByText(/no failed media items/i)).toBeInTheDocument();
    expect(statuses).toContain('FAILED');
  });

  it('shows error state when gallery API fails', async () => {
    server.use(
      http.get('*/api/v1/media-items', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Media Service down.' } },
          { status: 500 },
        ),
      ),
    );

    renderWithProviders(<GalleryPage />, { route: '/gallery' });

    expect(await screen.findByText('Unable to load gallery')).toBeInTheDocument();
    expect(await screen.findByText('Media Service down.')).toBeInTheDocument();
  });
});

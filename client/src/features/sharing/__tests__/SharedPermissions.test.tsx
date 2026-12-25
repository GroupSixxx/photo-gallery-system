import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenStore } from '@/shared/auth';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { AlbumDetailPage } from '@/features/albums/pages/AlbumDetailPage';
import { MediaDetailPage } from '@/features/media/pages/MediaDetailPage';
import { PublicSharePage } from '../pages/PublicSharePage';

const mediaId = '11111111-1111-4111-8111-111111111111';
const albumId = '22222222-2222-4222-8222-222222222222';

const recipient = {
  id: 'user-recipient',
  email: 'recipient@example.com',
  emailVerified: true,
  emailVerifiedAt: '2026-12-21T00:00:00.000Z',
  accountStatus: 'ACTIVE',
  createdAt: '2026-12-21T00:00:00.000Z',
};

const baseMedia = {
  mediaId,
  ownerId: 'user-owner',
  originAlbumId: albumId,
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

function emptyComments() {
  return HttpResponse.json({
    data: [],
    meta: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
  });
}

describe('Shared resource permissions and editing', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-url');
    URL.revokeObjectURL = vi.fn();
    tokenStore.setTokens({ accessToken: 'test-access', refreshToken: 'test-refresh' });
    server.use(
      http.get('*/api/v1/auth/me', () => HttpResponse.json({ user: recipient })),
      http.get('*/api/v1/media-items/:mediaId/content', () =>
        new HttpResponse(new Uint8Array([1, 2, 3]), {
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      ),
      http.get('*/api/v1/comments', () => emptyComments()),
    );
  });

  afterEach(() => {
    tokenStore.clearTokens();
    vi.restoreAllMocks();
  });

  it('shows the comment form for an incoming COMMENT share when detail lacks a permission', async () => {
    server.use(
      http.get('*/api/v1/albums/:albumId', () => HttpResponse.json({
        data: {
          albumId, ownerId: 'user-owner', title: 'Shared album', description: null,
          createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z',
        },
      })),
      http.get('*/api/v1/albums/:albumId/media', () => HttpResponse.json({
        data: [], meta: { page: 1, pageSize: 24, total: 0, totalPages: 0 },
      })),
      http.get('*/api/v1/sharing/shares/incoming', () => HttpResponse.json({
        data: [{ resourceType: 'ALBUM', resourceId: albumId, permission: 'COMMENT', status: 'active' }],
        meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
      })),
    );
    renderWithProviders(
      <Routes><Route path="/albums/:albumId" element={<AlbumDetailPage />} /></Routes>,
      { route: `/albums/${albumId}` },
    );
    expect(await screen.findByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add media/i })).not.toBeInTheDocument();
  });

  it('shows the comment form for a public COMMENT link', async () => {
    server.use(
      http.post('*/api/v1/sharing/public/resolve', () =>
        HttpResponse.json({
          data: {
            shareId: 'public-comment', resourceType: 'MEDIA', resourceId: mediaId,
            ownerId: 'user-owner', permission: 'COMMENT', isPublic: true, expiresAt: null,
          },
        }),
      ),
      http.get('*/api/v1/media-items/:mediaId', () =>
        HttpResponse.json({ data: { ...baseMedia, effectivePermission: 'VIEW' } }),
      ),
    );
    renderWithProviders(
      <Routes><Route path="/share/:token" element={<PublicSharePage />} /></Routes>,
      { route: '/share/public-comment-token' },
    );
    expect(await screen.findByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /post comment/i })).toBeInTheDocument();
  });

  it('shows the media picker for a public EDIT album link', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/sharing/public/resolve', () =>
        HttpResponse.json({
          data: {
            shareId: 'public-edit', resourceType: 'ALBUM', resourceId: albumId,
            ownerId: 'user-owner', permission: 'EDIT', isPublic: true, expiresAt: null,
          },
        }),
      ),
      http.get('*/api/v1/albums/:albumId', () =>
        HttpResponse.json({ data: { albumId, title: 'Public album', effectivePermission: 'VIEW' } }),
      ),
      http.get('*/api/v1/albums/:albumId/media', () =>
        HttpResponse.json({ data: [], meta: { page: 1, pageSize: 24, total: 0, totalPages: 0 } }),
      ),
      http.get('*/api/v1/media-items', () =>
        HttpResponse.json({ data: [baseMedia], meta: { page: 1, limit: 12, total: 1, totalPages: 1 } }),
      ),
    );
    renderWithProviders(
      <Routes><Route path="/share/:token" element={<PublicSharePage />} /></Routes>,
      { route: '/share/public-edit-token' },
    );
    await user.click(await screen.findByRole('button', { name: /^add media$/i }));
    expect(await screen.findByRole('dialog', { name: /select media/i })).toBeInTheDocument();
  });

  it('lets shared COMMENT recipients view/post comments but not edit media, forwarding album context', async () => {
    let seenAlbumHeader: string | null = null;
    server.use(
      http.get('*/api/v1/media-items/:mediaId', ({ request }) => {
        seenAlbumHeader = request.headers.get('x-share-album-id');
        return HttpResponse.json({ data: { ...baseMedia, effectivePermission: 'COMMENT' } });
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/media/:mediaId" element={<MediaDetailPage />} />
      </Routes>,
      { route: `/media/${mediaId}?albumId=${albumId}` },
    );

    expect(await screen.findByRole('heading', { name: 'sunset.jpg' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(seenAlbumHeader).toBe(albumId);
  });

  it('lets shared EDIT recipients rename media through PATCH with shared album context', async () => {
    const user = userEvent.setup();
    let patchBody: unknown = null;
    let patchAlbumHeader: string | null = null;

    server.use(
      http.get('*/api/v1/media-items/:mediaId', () =>
        HttpResponse.json({ data: { ...baseMedia, effectivePermission: 'EDIT' } }),
      ),
      http.patch('*/api/v1/media-items/:mediaId', async ({ request }) => {
        patchBody = await request.json();
        patchAlbumHeader = request.headers.get('x-share-album-id');
        return HttpResponse.json({
          data: { ...baseMedia, originalFilename: 'renamed.jpg', effectivePermission: 'EDIT' },
        });
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/media/:mediaId" element={<MediaDetailPage />} />
      </Routes>,
      { route: `/media/${mediaId}?albumId=${albumId}` },
    );

    await screen.findByRole('heading', { name: 'sunset.jpg' });
    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    const filenameInput = await screen.findByLabelText(/filename/i);
    await user.clear(filenameInput);
    await user.type(filenameInput, 'renamed.jpg');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Photo details updated')).toBeInTheDocument();
    expect(patchBody).toEqual({ originalFilename: 'renamed.jpg' });
    expect(patchAlbumHeader).toBe(albumId);
  });

  it('shows edit and comment controls for shared EDIT album recipients and hides them for VIEW', async () => {
    const user = userEvent.setup();
    const pickedMediaId = '33333333-3333-4333-8333-333333333333';
    let addMediaBody: unknown = null;

    server.use(
      http.get('*/api/v1/albums/:albumId', () =>
        HttpResponse.json({
          data: {
            albumId,
            ownerId: 'user-owner',
            title: 'Shared Album',
            description: null,
            createdAt: '2026-12-21T00:00:00.000Z',
            updatedAt: '2026-12-21T00:00:00.000Z',
            effectivePermission: 'EDIT',
          },
        }),
      ),
      http.get('*/api/v1/albums/:albumId/media', () =>
        HttpResponse.json({
          data: [{ albumId, mediaId, position: 0, addedAt: '2026-12-21T00:00:00.000Z' }],
          meta: { page: 1, pageSize: 24, total: 1, totalPages: 1 },
        }),
      ),
      http.get('*/api/v1/media-items', () =>
        HttpResponse.json({
          data: [
            {
              ...baseMedia,
              mediaId: pickedMediaId,
              ownerId: 'user-recipient',
              originalFilename: 'recipient-photo.jpg',
            },
          ],
          meta: { page: 1, limit: 12, total: 1, totalPages: 1 },
        }),
      ),
      http.post('*/api/v1/albums/:albumId/media', async ({ request }) => {
        addMediaBody = await request.json();
        return HttpResponse.json(
          {
            data: {
              albumId,
              mediaId: pickedMediaId,
              position: 1,
              addedAt: '2026-12-21T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
    );

    const { unmount } = renderWithProviders(
      <Routes>
        <Route path="/albums/:albumId" element={<AlbumDetailPage />} />
      </Routes>,
      { route: `/albums/${albumId}` },
    );

    expect(await screen.findByRole('heading', { name: 'Shared Album' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();
    expect(await screen.findByLabelText(/add a comment/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add media/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add media/i }));
    await user.click(await screen.findByRole('button', { name: /recipient-photo\.jpg/i }));
    await user.click(screen.getByRole('button', { name: /add selected/i }));

    expect(await screen.findByText('Media added to album')).toBeInTheDocument();
    expect(addMediaBody).toEqual({ mediaId: pickedMediaId });
    unmount();

    server.use(
      http.get('*/api/v1/albums/:albumId', () =>
        HttpResponse.json({
          data: {
            albumId,
            ownerId: 'user-owner',
            title: 'Shared Album',
            description: null,
            createdAt: '2026-12-21T00:00:00.000Z',
            updatedAt: '2026-12-21T00:00:00.000Z',
            effectivePermission: 'VIEW',
          },
        }),
      ),
    );

    renderWithProviders(
      <Routes>
        <Route path="/albums/:albumId" element={<AlbumDetailPage />} />
      </Routes>,
      { route: `/albums/${albumId}` },
    );

    expect(await screen.findByRole('heading', { name: 'Shared Album' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/add a comment/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add media/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /move photo/i })).not.toBeInTheDocument();
  });

  it('allows authenticated public-share EDIT users to rename media with the share token header', async () => {
    const user = userEvent.setup();
    const shareToken = 'public-edit-token-1234567890';
    let patchBody: unknown = null;
    let patchShareHeader: string | null = null;

    server.use(
      http.post('*/api/v1/sharing/public/resolve', () =>
        HttpResponse.json({
          data: {
            shareId: 'share-public-1',
            resourceType: 'MEDIA',
            resourceId: mediaId,
            ownerId: 'user-owner',
            permission: 'EDIT',
            isPublic: true,
            expiresAt: null,
          },
        }),
      ),
      http.get('*/api/v1/media-items/:mediaId', () =>
        HttpResponse.json({ data: { ...baseMedia, effectivePermission: 'EDIT' } }),
      ),
      http.patch('*/api/v1/media-items/:mediaId', async ({ request }) => {
        patchBody = await request.json();
        patchShareHeader = request.headers.get('x-share-token');
        return HttpResponse.json({
          data: { ...baseMedia, originalFilename: 'public-renamed.jpg', effectivePermission: 'EDIT' },
        });
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/share/:token" element={<PublicSharePage />} />
      </Routes>,
      { route: `/share/${shareToken}` },
    );

    await screen.findByRole('heading', { name: 'sunset.jpg' });
    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    const filenameInput = await screen.findByLabelText(/filename/i);
    await user.clear(filenameInput);
    await user.type(filenameInput, 'public-renamed.jpg');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Photo details updated')).toBeInTheDocument();
    expect(patchBody).toEqual({ originalFilename: 'public-renamed.jpg' });
    expect(patchShareHeader).toBe(shareToken);
  });
});

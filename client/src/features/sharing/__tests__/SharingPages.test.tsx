import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { ShareResourceDialog } from '../components/ShareResourceDialog';
import { PublicSharePage } from '../pages/PublicSharePage';

describe('ShareResourceDialog', () => {
  it('displays the one-time public share URL on creation', async () => {
    const user = userEvent.setup();
    let createPayload: unknown = null;

    server.use(
      http.post('*/api/v1/sharing/shares', async ({ request }) => {
        createPayload = await request.json();
        return HttpResponse.json(
          {
            data: {
              id: 'share-1',
              resourceType: 'MEDIA',
              resourceId: '55555555-5555-4555-8555-555555555555',
              ownerId: 'user-1',
              recipientUserId: null,
              permission: 'VIEW',
              isPublic: true,
              expiresAt: null,
              revokedAt: null,
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
              status: 'active',
              shareToken: 'public-token-1234567890',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(
      <ShareResourceDialog
        open
        onClose={() => undefined}
        resourceType="MEDIA"
        resourceId="55555555-5555-4555-8555-555555555555"
        resourceLabel="sunset.jpg"
      />,
    );

    await user.click(screen.getByRole('button', { name: /create share/i }));

    expect(
      await screen.findByText(/copy this link now/i),
    ).toBeInTheDocument();
    expect(
      (screen.getByLabelText(/public share url/i) as HTMLInputElement).value,
    ).toContain('/share/public-token-1234567890');
    expect(createPayload).toMatchObject({
      resourceType: 'MEDIA',
      resourceId: '55555555-5555-4555-8555-555555555555',
      permission: 'VIEW',
      isPublic: true,
    });
  });
});

describe('PublicSharePage', () => {
  it('handles expired share links cleanly', async () => {
    server.use(
      http.post('*/api/v1/sharing/public/resolve', () =>
        HttpResponse.json(
          { error: { code: 'SHARE_EXPIRED', message: 'Share link expired.' } },
          { status: 403 },
        ),
      ),
    );

    renderWithProviders(
      <Routes>
        <Route path="/share/:token" element={<PublicSharePage />} />
      </Routes>,
      { route: '/share/expired-token-1234567890' },
    );

    expect(await screen.findByText('This share link has expired')).toBeInTheDocument();
  });

  it('loads album details and media grid for valid public album shares', async () => {
    server.use(
      http.post('*/api/v1/sharing/public/resolve', () =>
        HttpResponse.json({
          data: {
            shareId: 'share-album-1',
            resourceType: 'ALBUM',
            resourceId: '66666666-6666-4666-8666-666666666666',
            ownerId: 'user-1',
            permission: 'VIEW',
            isPublic: true,
            expiresAt: null,
          },
        }),
      ),
      http.get('*/api/v1/albums/:albumId', () =>
        HttpResponse.json({
          data: {
            albumId: '66666666-6666-4666-8666-666666666666',
            ownerId: 'user-1',
            title: 'Weekend Trip',
            description: 'Photos from the lake',
            createdAt: '2026-12-21T00:00:00.000Z',
            updatedAt: '2026-12-21T00:00:00.000Z',
          },
        }),
      ),
      http.get('*/api/v1/albums/:albumId/media', () =>
        HttpResponse.json({
          data: [],
          meta: { page: 1, pageSize: 24, total: 0, totalPages: 0 },
        }),
      ),
    );

    renderWithProviders(
      <Routes>
        <Route path="/share/:token" element={<PublicSharePage />} />
      </Routes>,
      { route: '/share/valid-album-token-1234567890' },
    );

    expect(await screen.findByText('Weekend Trip')).toBeInTheDocument();
    expect(await screen.findByText('Photos from the lake')).toBeInTheDocument();
    expect(await screen.findByText('This shared album is empty')).toBeInTheDocument();
  });
});

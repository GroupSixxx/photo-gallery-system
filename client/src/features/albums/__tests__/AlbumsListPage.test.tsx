import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { AlbumsListPage } from '../pages/AlbumsListPage';

describe('AlbumsListPage', () => {
  it('lists albums using pageSize and creates a new album', async () => {
    const user = userEvent.setup();
    let seenPageSize: string | null = null;
    let createBody: unknown = null;

    server.use(
      http.get('*/api/v1/albums', ({ request }) => {
        seenPageSize = new URL(request.url).searchParams.get('pageSize');
        return HttpResponse.json({
          data: [
            {
              albumId: '33333333-3333-4333-8333-333333333333',
              ownerId: 'user-1',
              title: 'Graduation',
              description: 'Class of 2026',
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          ],
          meta: { page: 1, pageSize: 12, total: 1, totalPages: 1 },
        });
      }),
      http.post('*/api/v1/albums', async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json(
          {
            data: {
              albumId: '44444444-4444-4444-8444-444444444444',
              ownerId: 'user-1',
              title: 'Road Trip',
              description: null,
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(<AlbumsListPage />, { route: '/albums' });

    expect(await screen.findByText('Graduation')).toBeInTheDocument();
    expect(seenPageSize).toBe('12');

    await user.click(screen.getByRole('button', { name: /new album/i }));
    await user.type(screen.getByLabelText(/title/i), 'Road Trip');
    await user.click(screen.getByRole('button', { name: /create album/i }));

    expect(await screen.findByText('Album created')).toBeInTheDocument();
    expect(createBody).toEqual({ title: 'Road Trip', description: null });
  });
});

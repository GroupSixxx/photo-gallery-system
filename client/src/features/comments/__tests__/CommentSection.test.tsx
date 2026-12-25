import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tokenStore } from '@/shared/auth';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';
import { CommentSection } from '../components/CommentSection';

const targetId = '22222222-2222-4222-8222-222222222222';
const currentUser = {
  id: 'user-owner',
  email: 'meaza@example.com',
  emailVerified: true,
  emailVerifiedAt: '2026-12-21T00:00:00.000Z',
  accountStatus: 'ACTIVE',
  createdAt: '2026-12-21T00:00:00.000Z',
};

describe('CommentSection', () => {
  beforeEach(() => {
    tokenStore.setTokens({ accessToken: 'test-access', refreshToken: 'test-refresh' });
    server.use(
      http.get('*/api/v1/auth/me', () => HttpResponse.json({ user: currentUser })),
      http.get('*/api/v1/users/:userId', ({ params }) =>
        HttpResponse.json({
          data: {
            userId: params.userId,
            displayName: params.userId === 'user-owner' ? 'Meaza' : 'Mahlet',
          },
        }),
      ),
    );
  });

  afterEach(() => {
    tokenStore.clearTokens();
  });

  it('lists comments using pageSize and shows edit/delete only for own comments', async () => {
    let seenPageSize: string | null = null;
    server.use(
      http.get('*/api/v1/comments', ({ request }) => {
        seenPageSize = new URL(request.url).searchParams.get('pageSize');
        return HttpResponse.json({
          data: [
            {
              commentId: 'c-1',
              targetType: 'MEDIA',
              targetId,
              authorId: 'user-owner',
              parentId: null,
              content: 'My own comment',
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
            {
              commentId: 'c-2',
              targetType: 'MEDIA',
              targetId,
              authorId: 'user-other',
              parentId: null,
              content: 'Someone else comment',
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          ],
          meta: { page: 1, pageSize: 10, total: 2, totalPages: 1 },
        });
      }),
    );

    renderWithProviders(<CommentSection targetType="MEDIA" targetId={targetId} />);

    expect(await screen.findByText('My own comment')).toBeInTheDocument();
    expect(await screen.findByText('Someone else comment')).toBeInTheDocument();
    expect(seenPageSize).toBe('10');
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
  });

  it('creates a new comment and validates empty submissions', async () => {
    const user = userEvent.setup();
    let createdBody: unknown = null;

    server.use(
      http.get('*/api/v1/comments', () =>
        HttpResponse.json({
          data: [],
          meta: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
        }),
      ),
      http.post('*/api/v1/comments', async ({ request }) => {
        createdBody = await request.json();
        return HttpResponse.json(
          {
            data: {
              commentId: 'c-new',
              targetType: 'MEDIA',
              targetId,
              authorId: 'user-owner',
              parentId: null,
              content: 'Great shot!',
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(<CommentSection targetType="MEDIA" targetId={targetId} />);

    await screen.findByText('No comments yet');
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    expect(await screen.findByText('Please enter a comment.')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/add a comment/i), 'Great shot!');
    await user.click(screen.getByRole('button', { name: /post comment/i }));

    expect(await screen.findByText('Comment posted')).toBeInTheDocument();
    expect(createdBody).toEqual({
      targetType: 'MEDIA',
      targetId,
      content: 'Great shot!',
    });
  });

  it('forwards share token and shared album context headers when viewing and posting comments', async () => {
    const user = userEvent.setup();
    const albumId = '33333333-3333-4333-8333-333333333333';
    const shareToken = 'shared-album-token-1234567890';
    const seenHeaders: Array<{ shareToken: string | null; shareAlbumId: string | null }> = [];

    server.use(
      http.get('*/api/v1/comments', ({ request }) => {
        seenHeaders.push({
          shareToken: request.headers.get('x-share-token'),
          shareAlbumId: request.headers.get('x-share-album-id'),
        });
        return HttpResponse.json({
          data: [],
          meta: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
        });
      }),
      http.post('*/api/v1/comments', ({ request }) => {
        seenHeaders.push({
          shareToken: request.headers.get('x-share-token'),
          shareAlbumId: request.headers.get('x-share-album-id'),
        });
        return HttpResponse.json(
          {
            data: {
              commentId: 'c-shared',
              targetType: 'MEDIA',
              targetId,
              authorId: 'user-owner',
              parentId: null,
              content: 'Shared comment',
              createdAt: '2026-12-21T00:00:00.000Z',
              updatedAt: '2026-12-21T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(
      <CommentSection
        targetType="MEDIA"
        targetId={targetId}
        shareToken={shareToken}
        shareAlbumId={albumId}
      />,
    );

    await screen.findByText('No comments yet');
    await user.type(screen.getByLabelText(/add a comment/i), 'Shared comment');
    await user.click(screen.getByRole('button', { name: /post comment/i }));
    expect(await screen.findByText('Comment posted')).toBeInTheDocument();

    expect(seenHeaders.length).toBeGreaterThanOrEqual(2);
    expect(seenHeaders[0]).toEqual({ shareToken, shareAlbumId: albumId });
    expect(seenHeaders[1]).toEqual({ shareToken, shareAlbumId: albumId });
  });
});

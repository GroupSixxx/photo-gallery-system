import { http, HttpResponse } from 'msw';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NotificationsPage } from '../pages/NotificationsPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

const unreadNotification = {
  notificationId: 'n-1',
  userId: 'user-1',
  channel: 'IN_APP',
  type: 'comment.created',
  title: 'New comment on your photo',
  bodyPreview: 'Alice commented: "Great shot!"',
  sourceEventId: 'evt-1',
  sourceEventType: 'comment.created',
  status: 'SENT',
  readAt: null,
  sentAt: '2026-12-22T10:00:00.000Z',
  createdAt: '2026-12-22T10:00:00.000Z',
};

describe('NotificationsPage', () => {
  it('marks unread notifications across pages as read', async () => {
    const user = userEvent.setup();
    const marked = new Set<string>();
    const items = [unreadNotification, { ...unreadNotification, notificationId: 'n-2' }];
    server.use(
      http.get('*/api/v1/notifications', ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get('page') ?? 1);
        const limit = Number(url.searchParams.get('limit') ?? 10);
        const unreadOnly = url.searchParams.get('unreadOnly') === 'true';
        const all = items.map((item) => ({ ...item, readAt: marked.has(item.notificationId) ? '2026-12-22T11:00:00Z' : null }));
        const matching = unreadOnly ? all.filter((item) => !item.readAt) : all;
        const paged = limit === 100 ? matching.slice(page - 1, page) : matching.slice(0, limit);
        return HttpResponse.json({ data: paged, meta: { page, limit, total: matching.length, totalPages: limit === 100 ? matching.length : 1 } });
      }),
      http.patch('*/api/v1/notifications/:notificationId/read', ({ params }) => {
        marked.add(String(params.notificationId));
        return HttpResponse.json({ data: { ...unreadNotification, readAt: '2026-12-22T11:00:00Z' } });
      }),
    );
    renderWithProviders(<NotificationsPage />);
    const button = await screen.findByRole('button', { name: /mark all as read/i });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(marked).toEqual(new Set(['n-1', 'n-2'])));
    expect(await screen.findByText('All notifications marked as read')).toBeInTheDocument();
  });

  it('lists notifications and marks one as read', async () => {
    const user = userEvent.setup();
    let markedId: string | null = null;
    let isRead = false;

    server.use(
      http.get('*/api/v1/notifications', ({ request }) => {
        const url = new URL(request.url);
        const unreadOnly = url.searchParams.get('unreadOnly') === 'true';
        const item = { ...unreadNotification, readAt: isRead ? '2026-12-22T11:00:00.000Z' : null };
        const data = unreadOnly && isRead ? [] : [item];
        return HttpResponse.json({
          data,
          meta: {
            page: 1,
            limit: Number(url.searchParams.get('limit') ?? '10'),
            total: unreadOnly ? (isRead ? 0 : 1) : 1,
            totalPages: 1,
          },
        });
      }),
      http.patch('*/api/v1/notifications/:notificationId/read', ({ params }) => {
        markedId = String(params.notificationId);
        isRead = true;
        return HttpResponse.json({
          data: { ...unreadNotification, readAt: '2026-12-22T11:00:00.000Z' },
        });
      }),
    );

    renderWithProviders(<NotificationsPage />);

    expect(await screen.findByText('New comment on your photo')).toBeInTheDocument();
    expect(screen.getByText(/great shot/i)).toBeInTheDocument();
    expect(screen.getByText('Unread')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /mark as read/i }));

    await waitFor(() => expect(markedId).toBe('n-1'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /mark as read/i })).not.toBeInTheDocument(),
    );
  });

  it('shows an empty state when there are no notifications', async () => {
    server.use(
      http.get('*/api/v1/notifications', () =>
        HttpResponse.json({ data: [], meta: { page: 1, limit: 10, total: 0, totalPages: 0 } }),
      ),
    );

    renderWithProviders(<NotificationsPage />);

    expect(await screen.findByText('No notifications yet')).toBeInTheDocument();
  });
});

import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ProfilePage } from '../pages/ProfilePage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

const profile = {
  userId: 'user-1',
  displayName: 'Alice Photographer',
  bio: 'I like mountains.',
  createdAt: '2026-12-21T00:00:00.000Z',
  updatedAt: '2026-12-21T00:00:00.000Z',
};

describe('ProfilePage', () => {
  it('loads the profile and saves edits', async () => {
    const user = userEvent.setup();
    let patchBody: unknown = null;
    server.use(
      http.get('*/api/v1/users/me', () => HttpResponse.json({ data: profile })),
      http.patch('*/api/v1/users/me', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({
          data: { ...profile, displayName: 'Alice Updated', bio: 'New bio' },
        });
      }),
    );

    renderWithProviders(<ProfilePage />);

    const nameInput = await screen.findByLabelText(/display name/i);
    expect(nameInput).toHaveValue('Alice Photographer');

    await user.clear(nameInput);
    await user.type(nameInput, 'Alice Updated');
    const bioInput = screen.getByLabelText(/bio/i);
    await user.clear(bioInput);
    await user.type(bioInput, 'New bio');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('Your profile has been saved.')).toBeInTheDocument();
    expect(patchBody).toEqual({ displayName: 'Alice Updated', bio: 'New bio' });
    expect(await screen.findByText('Alice Updated')).toBeInTheDocument();
  });

  it('shows an error state when the profile cannot load', async () => {
    server.use(
      http.get('*/api/v1/users/me', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'User Service unavailable.' } },
          { status: 500 },
        ),
      ),
    );

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByText('Unable to load your profile')).toBeInTheDocument();
    expect(await screen.findByText('User Service unavailable.')).toBeInTheDocument();
  });
});

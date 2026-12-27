import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { tokenStore } from '@/shared/auth/tokenStore';
import { AccountSettingsPage } from '../pages/AccountSettingsPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

const authUser = {
  id: 'user-1',
  email: 'alice@example.com',
  emailVerified: true,
  emailVerifiedAt: '2026-12-21T00:00:00.000Z',
  accountStatus: 'ACTIVE',
  createdAt: '2026-12-21T00:00:00.000Z',
};

const preferences = {
  locale: 'en',
  notificationPreferences: { emailEnabled: true },
};

function seedAuthenticatedSession(): void {
  tokenStore.setTokens({
    accessToken: 'access-token',
    refreshToken: 'refresh-token-12345678901234567890',
  });
  server.use(
    http.post('*/api/v1/auth/refresh', () =>
      HttpResponse.json({
        accessToken: 'access-token',
        refreshToken: 'refresh-token-12345678901234567890',
        tokenType: 'Bearer',
        expiresIn: 900,
        accessTokenExpiresAt: '2026-12-23T00:00:00.000Z',
        refreshTokenExpiresAt: '2027-01-23T00:00:00.000Z',
      }),
    ),
    http.get('*/api/v1/auth/me', () => HttpResponse.json({ user: authUser })),
    http.get('*/api/v1/users/me/preferences', () => HttpResponse.json({ data: preferences })),
  );
}

describe('AccountSettingsPage', () => {
  it('loads account details and saves locale and email notification preferences', async () => {
    const user = userEvent.setup();
    seedAuthenticatedSession();
    let patchBody: unknown = null;
    server.use(
      http.patch('*/api/v1/users/me/preferences', async ({ request }) => {
        patchBody = await request.json();
        return HttpResponse.json({
          data: { locale: 'fr', notificationPreferences: { emailEnabled: false } },
        });
      }),
    );

    renderWithProviders(<AccountSettingsPage />);

    expect(await screen.findByText('alice@example.com')).toBeInTheDocument();

    const localeSelect = await screen.findByLabelText(/language \/ locale/i);
    await user.selectOptions(localeSelect, 'fr');
    await user.click(screen.getByRole('switch', { name: /email notifications/i }));
    await user.click(screen.getByRole('button', { name: /save preferences/i }));

    expect(await screen.findByText('Your preferences have been saved.')).toBeInTheDocument();
    expect(patchBody).toEqual({
      locale: 'fr',
      notificationPreferences: { emailEnabled: false },
    });
  });

  it('signs out of all devices after confirmation', async () => {
    const user = userEvent.setup();
    seedAuthenticatedSession();
    let logoutAllCalls = 0;
    server.use(
      http.post('*/api/v1/auth/logout-all', () => {
        logoutAllCalls += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderWithProviders(
      <Routes>
        <Route path="/settings/account" element={<AccountSettingsPage />} />
        <Route path="/login" element={<div>Login destination</div>} />
      </Routes>,
      { route: '/settings/account' },
    );

    await screen.findByText('alice@example.com');
    await user.click(screen.getByRole('button', { name: /sign out of all devices/i }));
    expect(
      await screen.findByText('Sign out of all devices?', { selector: 'h2' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /sign out everywhere/i }));

    expect(await screen.findByText('Login destination')).toBeInTheDocument();
    await waitFor(() => expect(logoutAllCalls).toBe(1));
  });
});

import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LoginPage } from '../pages/LoginPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

function renderLogin(route = '/login') {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/gallery" element={<div>Gallery destination</div>} />
    </Routes>,
    { route },
  );
}

describe('LoginPage', () => {
  it('shows validation errors when submitted empty', async () => {
    const user = userEvent.setup();
    renderLogin();

    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Email is required')).toBeInTheDocument();
    expect(await screen.findByText('Password is required')).toBeInTheDocument();
  });

  it('signs in and redirects to the gallery', async () => {
    const user = userEvent.setup();
    const requestBodies: unknown[] = [];
    server.use(
      http.post('*/api/v1/auth/login', async ({ request }) => {
        requestBodies.push(await request.json());
        return HttpResponse.json({
          accessToken: 'access-token',
          refreshToken: 'refresh-token-12345678901234567890',
          tokenType: 'Bearer',
          expiresIn: 900,
          accessTokenExpiresAt: '2026-12-23T00:00:00.000Z',
          refreshTokenExpiresAt: '2027-01-23T00:00:00.000Z',
          user: {
            id: 'user-1',
            email: 'alice@example.com',
            emailVerified: true,
            emailVerifiedAt: '2026-12-21T00:00:00.000Z',
            accountStatus: 'ACTIVE',
            createdAt: '2026-12-21T00:00:00.000Z',
          },
        });
      }),
    );

    renderLogin();

    await user.type(screen.getByLabelText(/^email/i), 'Alice@Example.com');
    await user.type(screen.getByLabelText(/^password/i), 'CorrectHorse1');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Gallery destination')).toBeInTheDocument();
    expect(requestBodies).toEqual([{ email: 'alice@example.com', password: 'CorrectHorse1' }]);
  });

  it('displays the API error message on invalid credentials', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/auth/login', () =>
        HttpResponse.json(
          { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } },
          { status: 401 },
        ),
      ),
    );

    renderLogin();

    await user.type(screen.getByLabelText(/^email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'WrongPass1');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Gallery destination')).not.toBeInTheDocument());
  });
});

import { http, HttpResponse } from 'msw';
import { Route, Routes, useLocation } from 'react-router-dom';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { tokenStore } from '@/shared/auth/tokenStore';
import { ProtectedRoute, PublicOnlyRoute } from '../guards';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

function LocationDisplay(): React.JSX.Element {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

const user = {
  id: 'user-1',
  email: 'alice@example.com',
  emailVerified: true,
  emailVerifiedAt: '2026-12-21T00:00:00.000Z',
  accountStatus: 'ACTIVE',
  createdAt: '2026-12-21T00:00:00.000Z',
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
    http.get('*/api/v1/auth/me', () => HttpResponse.json({ user })),
  );
}

describe('route guards', () => {
  it('redirects unauthenticated users from protected routes to login with returnTo', async () => {
    renderWithProviders(
      <Routes>
        <Route
          path="/gallery"
          element={
            <ProtectedRoute>
              <div>Protected gallery</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<LocationDisplay />} />
      </Routes>,
      { route: '/gallery?view=grid' },
    );

    expect(await screen.findByTestId('location')).toHaveTextContent(
      '/login?returnTo=%2Fgallery%3Fview%3Dgrid',
    );
    expect(screen.queryByText('Protected gallery')).not.toBeInTheDocument();
  });

  it('renders protected content for an authenticated session', async () => {
    seedAuthenticatedSession();
    renderWithProviders(
      <Routes>
        <Route
          path="/gallery"
          element={
            <ProtectedRoute>
              <div>Protected gallery</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<div>Login page</div>} />
      </Routes>,
      { route: '/gallery' },
    );

    expect(await screen.findByText('Protected gallery')).toBeInTheDocument();
  });

  it('redirects authenticated users away from public-only routes', async () => {
    seedAuthenticatedSession();
    renderWithProviders(
      <Routes>
        <Route
          path="/login"
          element={
            <PublicOnlyRoute>
              <div>Login form</div>
            </PublicOnlyRoute>
          }
        />
        <Route path="/gallery" element={<div>Gallery page</div>} />
      </Routes>,
      { route: '/login?returnTo=%2Fgallery' },
    );

    expect(await screen.findByText('Gallery page')).toBeInTheDocument();
    expect(screen.queryByText('Login form')).not.toBeInTheDocument();
  });

  it('renders public-only content for anonymous visitors', async () => {
    renderWithProviders(
      <PublicOnlyRoute>
        <div>Login form</div>
      </PublicOnlyRoute>,
    );

    expect(await screen.findByText('Login form')).toBeInTheDocument();
  });
});

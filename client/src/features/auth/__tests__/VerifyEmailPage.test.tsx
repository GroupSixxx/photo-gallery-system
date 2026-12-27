import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { VerifyEmailPage } from '../pages/VerifyEmailPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

describe('VerifyEmailPage', () => {
  it('automatically verifies the token from the query string', async () => {
    let requestBody: unknown = null;
    server.use(
      http.post('*/api/v1/auth/verify-email', async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({ message: 'Email verified successfully.' });
      }),
    );

    renderWithProviders(<VerifyEmailPage />, {
      route: '/verify-email?token=verify-token-12345678901234567890',
    });

    expect(await screen.findByText('Email verified')).toBeInTheDocument();
    expect(screen.getByText('Email verified successfully.')).toBeInTheDocument();
    expect(requestBody).toEqual({ token: 'verify-token-12345678901234567890' });
  });

  it('shows an error for an invalid token and supports resending', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/auth/verify-email', () =>
        HttpResponse.json(
          { error: { code: 'INVALID_TOKEN', message: 'Verification token is invalid.' } },
          { status: 400 },
        ),
      ),
      http.post('*/api/v1/auth/resend-verification', () =>
        HttpResponse.json({
          message: 'If an unverified account exists for this email, a new verification email has been sent.',
        }),
      ),
    );

    renderWithProviders(<VerifyEmailPage />, { route: '/verify-email' });

    await user.type(screen.getByLabelText(/verification token/i), 'bad-token-12345678901234567890');
    await user.click(screen.getByRole('button', { name: /^verify email$/i }));

    expect(await screen.findByText('Verification failed')).toBeInTheDocument();
    expect(screen.getByText('Verification token is invalid.')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    await user.click(screen.getByRole('button', { name: /resend verification email/i }));

    expect(
      await screen.findByText(
        'If an unverified account exists for this email, a new verification email has been sent.',
      ),
    ).toBeInTheDocument();
  });
});

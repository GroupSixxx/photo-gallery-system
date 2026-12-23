import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

describe('ForgotPasswordPage', () => {
  it('validates the email field', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ForgotPasswordPage />);

    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByText('Email is required')).toBeInTheDocument();
  });

  it('sends a reset email and shows the generic success message', async () => {
    const user = userEvent.setup();
    let requestBody: unknown = null;
    server.use(
      http.post('*/api/v1/auth/forgot-password', async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json(
          {
            message:
              'If an account exists for this email, a password reset email has been sent.',
          },
          { status: 202 },
        );
      }),
    );

    renderWithProviders(<ForgotPasswordPage />);

    await user.type(screen.getByLabelText(/^email/i), ' Alice@Example.com ');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(
      screen.getByText('If an account exists for this email, a password reset email has been sent.'),
    ).toBeInTheDocument();
    expect(requestBody).toEqual({ email: 'alice@example.com' });
  });

  it('shows the API error when the request fails', async () => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/auth/forgot-password', () =>
        HttpResponse.json(
          { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again later.' } },
          { status: 429 },
        ),
      ),
    );

    renderWithProviders(<ForgotPasswordPage />);

    await user.type(screen.getByLabelText(/^email/i), 'alice@example.com');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByText('Too many requests. Try again later.')).toBeInTheDocument();
  });
});

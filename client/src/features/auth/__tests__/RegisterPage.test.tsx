import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RegisterPage } from '../pages/RegisterPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

describe('RegisterPage', () => {
  it('validates password rules and confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RegisterPage />);

    await user.type(screen.getByLabelText(/^email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'short');
    await user.type(screen.getByLabelText(/confirm password/i), 'different');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });

  it('registers an account and shows the verification state', async () => {
    const user = userEvent.setup();
    let registeredBody: unknown = null;
    server.use(
      http.post('*/api/v1/auth/register', async ({ request }) => {
        registeredBody = await request.json();
        return HttpResponse.json(
          {
            message: 'Registration successful. Check your email to verify your account.',
            user: {
              id: 'user-1',
              email: 'alice@example.com',
              emailVerified: false,
              emailVerifiedAt: null,
              accountStatus: 'ACTIVE',
              createdAt: '2026-12-21T00:00:00.000Z',
            },
          },
          { status: 201 },
        );
      }),
    );

    renderWithProviders(<RegisterPage />);

    await user.type(screen.getByLabelText(/^email/i), 'alice@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'CorrectHorse1');
    await user.type(screen.getByLabelText(/confirm password/i), 'CorrectHorse1');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByText('Check your email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resend verification email/i })).toBeInTheDocument();
    expect(registeredBody).toEqual({ email: 'alice@example.com', password: 'CorrectHorse1' });
  });
});

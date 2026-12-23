import { http, HttpResponse } from 'msw';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { renderWithProviders } from '@/test/renderWithProviders';
import { server } from '@/test/server';

describe('ResetPasswordPage', () => {
  it('reads the token from the query string and resets the password', async () => {
    const user = userEvent.setup();
    let requestBody: unknown = null;
    server.use(
      http.post('*/api/v1/auth/reset-password', async ({ request }) => {
        requestBody = await request.json();
        return HttpResponse.json({ message: 'Password has been reset. Please sign in again.' });
      }),
    );

    renderWithProviders(<ResetPasswordPage />, {
      route: '/reset-password?token=reset-token-12345678901234567890',
    });

    expect(screen.getByLabelText(/reset token/i)).toHaveValue(
      'reset-token-12345678901234567890',
    );

    await user.type(screen.getByLabelText(/^new password/i), 'NewCorrect1');
    await user.type(screen.getByLabelText(/confirm new password/i), 'NewCorrect1');
    await user.click(screen.getByRole('button', { name: /reset password/i }));

    expect(await screen.findByText('Password updated')).toBeInTheDocument();
    expect(
      screen.getByText('Password has been reset. Please sign in again.'),
    ).toBeInTheDocument();
    expect(requestBody).toEqual({
      token: 'reset-token-12345678901234567890',
      newPassword: 'NewCorrect1',
    });
  });

  it('rejects mismatched passwords before calling the API', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ResetPasswordPage />);

    await user.type(screen.getByLabelText(/reset token/i), 'reset-token-12345678901234567890');
    await user.type(screen.getByLabelText(/^new password/i), 'NewCorrect1');
    await user.type(screen.getByLabelText(/confirm new password/i), 'Different1');
    await user.click(screen.getByRole('button', { name: /reset password/i }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });
});

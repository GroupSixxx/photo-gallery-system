import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '@/shared/auth';
import { getErrorMessage } from '@/shared/types/api';
import { ROUTES } from '@/shared/lib/routes';
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, FormField, Input } from '@/shared/ui';

type VerifyState = 'idle' | 'verifying' | 'success' | 'error';

export function VerifyEmailPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const tokenFromQuery = searchParams.get('token') ?? '';
  const [state, setState] = useState<VerifyState>('idle');
  const [message, setMessage] = useState<string>('');
  const [resendEmail, setResendEmail] = useState('');
  const [resendStatus, setResendStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [resending, setResending] = useState(false);
  const attemptedToken = useRef<string | null>(null);

  async function verify(token: string): Promise<void> {
    const trimmed = token.trim();
    if (!trimmed) {
      setState('error');
      setMessage('Enter the verification token from your email.');
      return;
    }
    setState('verifying');
    setMessage('');
    try {
      const response = await authApi.verifyEmail(trimmed);
      setState('success');
      setMessage(response.message);
    } catch (error) {
      setState('error');
      setMessage(getErrorMessage(error, 'This verification link is invalid or has expired.'));
    }
  }

  useEffect(() => {
    if (!tokenFromQuery) return;
    if (attemptedToken.current === tokenFromQuery) return;
    attemptedToken.current = tokenFromQuery;
    void verify(tokenFromQuery);
  }, [tokenFromQuery]);

  async function handleResend(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!resendEmail.trim()) {
      setResendStatus({ type: 'error', message: 'Enter the email address you registered with.' });
      return;
    }
    setResending(true);
    setResendStatus(null);
    try {
      const response = await authApi.resendVerification(resendEmail.trim().toLowerCase());
      setResendStatus({ type: 'success', message: response.message });
    } catch (error) {
      setResendStatus({
        type: 'error',
        message: getErrorMessage(error, 'Unable to resend the verification email.'),
      });
    } finally {
      setResending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Verify your email</CardTitle>
        <CardDescription>Confirm your email address to activate your account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {state === 'verifying' ? <Alert variant="info">Verifying your email…</Alert> : null}
        {state === 'success' ? (
          <Alert variant="success" title="Email verified">
            {message || 'Your email is verified. You can now sign in.'}
          </Alert>
        ) : null}
        {state === 'error' ? (
          <Alert variant="error" title="Verification failed">
            {message}
          </Alert>
        ) : null}

        {state !== 'success' ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const input = form.elements.namedItem('token') as HTMLInputElement | null;
              void verify(input?.value ?? '');
            }}
          >
            <FormField
              label="Verification token"
              htmlFor="verify-token"
              hint="Paste the token from the verification link if it did not open automatically."
            >
              <Input
                id="verify-token"
                name="token"
                defaultValue={tokenFromQuery}
                placeholder="Verification token"
              />
            </FormField>
            <Button type="submit" className="w-full" loading={state === 'verifying'}>
              Verify email
            </Button>
          </form>
        ) : null}

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <p className="mb-3 text-sm font-medium text-slate-800">Didn&apos;t get the email?</p>
          <form className="space-y-3" onSubmit={(event) => void handleResend(event)}>
            <FormField label="Email address" htmlFor="resend-email">
              <Input
                id="resend-email"
                type="email"
                value={resendEmail}
                onChange={(event) => setResendEmail(event.target.value)}
                placeholder="you@example.com"
              />
            </FormField>
            <Button type="submit" variant="outline" loading={resending}>
              Resend verification email
            </Button>
          </form>
          {resendStatus ? (
            <Alert variant={resendStatus.type} className="mt-3">
              {resendStatus.message}
            </Alert>
          ) : null}
        </div>

        <p className="text-center text-sm text-slate-600">
          <Link to={ROUTES.login} className="font-medium text-brand-700 hover:underline">
            Back to sign in
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}

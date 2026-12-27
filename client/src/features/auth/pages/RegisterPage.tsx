import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { authApi } from '@/shared/auth';
import { getErrorMessage } from '@/shared/types/api';
import { ROUTES } from '@/shared/lib/routes';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormField,
  Input,
} from '@/shared/ui';
import { registerSchema, type RegisterFormValues } from '../schemas';

interface RegisteredState {
  email: string;
  message: string;
}

export function RegisterPage(): React.JSX.Element {
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [registered, setRegistered] = useState<RegisteredState | null>(null);
  const [resendStatus, setResendStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [resending, setResending] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { email: '', password: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      const response = await authApi.register({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });
      setRegistered({ email: response.user.email, message: response.message });
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Unable to create your account. Please try again.'));
    }
  });

  async function handleResend(): Promise<void> {
    if (!registered) return;
    setResending(true);
    setResendStatus(null);
    try {
      const response = await authApi.resendVerification(registered.email);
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

  if (registered) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Check your email</CardTitle>
          <CardDescription>{registered.message}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="success" title="Verification email sent">
            We sent a verification link to <strong>{registered.email}</strong>. Open the link to
            activate your account before signing in.
          </Alert>

          {resendStatus ? <Alert variant={resendStatus.type}>{resendStatus.message}</Alert> : null}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" loading={resending} onClick={() => void handleResend()}>
              Resend verification email
            </Button>
            <Link to={ROUTES.login} className="sm:flex-1">
              <Button className="w-full">Continue to sign in</Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Create your account</CardTitle>
        <CardDescription>Start organizing and sharing your photos.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          {submitError ? <Alert variant="error">{submitError}</Alert> : null}

          <FormField label="Email" htmlFor="register-email" error={errors.email?.message} required>
            <Input
              id="register-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              invalid={Boolean(errors.email)}
              {...register('email')}
            />
          </FormField>

          <FormField
            label="Password"
            htmlFor="register-password"
            error={errors.password?.message}
            hint="8–72 characters with at least one letter and one number."
            required
          >
            <Input
              id="register-password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              invalid={Boolean(errors.password)}
              {...register('password')}
            />
          </FormField>

          <FormField
            label="Confirm password"
            htmlFor="register-confirm-password"
            error={errors.confirmPassword?.message}
            required
          >
            <Input
              id="register-confirm-password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              invalid={Boolean(errors.confirmPassword)}
              {...register('confirmPassword')}
            />
          </FormField>

          <Button type="submit" className="w-full" loading={isSubmitting}>
            Create account
          </Button>

          <p className="text-center text-sm text-slate-600">
            Already have an account?{' '}
            <Link to={ROUTES.login} className="font-medium text-brand-700 hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

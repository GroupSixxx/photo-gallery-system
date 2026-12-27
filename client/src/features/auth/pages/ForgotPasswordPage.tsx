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
import { forgotPasswordSchema, type ForgotPasswordFormValues } from '../schemas';

export function ForgotPasswordPage(): React.JSX.Element {
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      const response = await authApi.forgotPassword(values.email.trim().toLowerCase());
      setSentMessage(response.message);
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Unable to send the reset email. Please try again.'));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Forgot password</CardTitle>
        <CardDescription>
          Enter your email and we will send you a link to reset your password.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          {submitError ? <Alert variant="error">{submitError}</Alert> : null}
          {sentMessage ? (
            <Alert variant="success" title="Check your email">
              {sentMessage}
            </Alert>
          ) : null}

          <FormField label="Email" htmlFor="forgot-email" error={errors.email?.message} required>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              invalid={Boolean(errors.email)}
              {...register('email')}
            />
          </FormField>

          <Button type="submit" className="w-full" loading={isSubmitting}>
            Send reset link
          </Button>

          <p className="text-center text-sm text-slate-600">
            Remembered your password?{' '}
            <Link to={ROUTES.login} className="font-medium text-brand-700 hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

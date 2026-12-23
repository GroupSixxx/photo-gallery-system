import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
import { resetPasswordSchema, type ResetPasswordFormValues } from '../schemas';

export function ResetPasswordPage(): React.JSX.Element {
  const [searchParams] = useSearchParams();
  const tokenFromQuery = searchParams.get('token') ?? '';
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordFormValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token: tokenFromQuery, newPassword: '', confirmPassword: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      const response = await authApi.resetPassword({
        token: values.token.trim(),
        newPassword: values.newPassword,
      });
      setSuccessMessage(response.message);
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Unable to reset your password. Please try again.'));
    }
  });

  if (successMessage) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Password updated</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Alert variant="success">{successMessage}</Alert>
          <Link to={ROUTES.login} className="block">
            <Button className="w-full">Sign in with your new password</Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Reset password</CardTitle>
        <CardDescription>Choose a new password for your account.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          {submitError ? <Alert variant="error">{submitError}</Alert> : null}

          <FormField label="Reset token" htmlFor="reset-token" error={errors.token?.message} required>
            <Input
              id="reset-token"
              type="text"
              placeholder="Token from your reset link"
              invalid={Boolean(errors.token)}
              {...register('token')}
            />
          </FormField>

          <FormField
            label="New password"
            htmlFor="reset-password"
            error={errors.newPassword?.message}
            hint="8–72 characters with at least one letter and one number."
            required
          >
            <Input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              invalid={Boolean(errors.newPassword)}
              {...register('newPassword')}
            />
          </FormField>

          <FormField
            label="Confirm new password"
            htmlFor="reset-confirm-password"
            error={errors.confirmPassword?.message}
            required
          >
            <Input
              id="reset-confirm-password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              invalid={Boolean(errors.confirmPassword)}
              {...register('confirmPassword')}
            />
          </FormField>

          <Button type="submit" className="w-full" loading={isSubmitting}>
            Reset password
          </Button>

          <p className="text-center text-sm text-slate-600">
            <Link to={ROUTES.login} className="font-medium text-brand-700 hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

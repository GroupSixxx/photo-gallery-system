import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@/shared/auth';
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
import { loginSchema, type LoginFormValues } from '../schemas';

function resolveReturnTo(raw: string | null): string {
  if (!raw) return ROUTES.gallery;
  if (!raw.startsWith('/') || raw.startsWith('//')) return ROUTES.gallery;
  if (raw.startsWith(ROUTES.login) || raw.startsWith(ROUTES.register)) return ROUTES.gallery;
  return raw;
}

export function LoginPage(): React.JSX.Element {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const returnTo = resolveReturnTo(new URLSearchParams(location.search).get('returnTo'));

  const onSubmit = handleSubmit(async (values) => {
    setSubmitError(null);
    try {
      const signedInUser = await login({
        email: values.email.trim().toLowerCase(),
        password: values.password,
      });
      if (signedInUser.role === 'ADMIN') {
        const allowAdminReturn =
          returnTo.startsWith(ROUTES.admin) || returnTo.startsWith('/settings');
        navigate(allowAdminReturn ? returnTo : ROUTES.admin, { replace: true });
      } else {
        navigate(returnTo.startsWith(ROUTES.admin) ? ROUTES.gallery : returnTo, {
          replace: true,
        });
      }
    } catch (error) {
      setSubmitError(getErrorMessage(error, 'Unable to sign in. Please try again.'));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">Sign in</CardTitle>
        <CardDescription>Welcome back. Sign in to access your photo gallery.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          {submitError ? <Alert variant="error">{submitError}</Alert> : null}

          <FormField label="Email" htmlFor="login-email" error={errors.email?.message} required>
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              invalid={Boolean(errors.email)}
              {...register('email')}
            />
          </FormField>

          <FormField label="Password" htmlFor="login-password" error={errors.password?.message} required>
            <div className="relative">
              <Input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="••••••••"
                className="pr-11"
                invalid={Boolean(errors.password)}
                {...register('password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-xl p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </FormField>

          <div className="flex items-center justify-end">
            <Link
              to={ROUTES.forgotPassword}
              className="text-sm font-medium text-brand-700 hover:underline"
            >
              Forgot password?
            </Link>
          </div>

          <Button type="submit" className="w-full" loading={isSubmitting}>
            Sign in
          </Button>

          <p className="text-center text-sm text-slate-600">
            New here?{' '}
            <Link to={ROUTES.register} className="font-medium text-brand-700 hover:underline">
              Create an account
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

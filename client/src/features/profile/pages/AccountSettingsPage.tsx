import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/shared/auth';
import { getErrorMessage } from '@/shared/types/api';
import { ROUTES } from '@/shared/lib/routes';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  FormField,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  useToast,
} from '@/shared/ui';
import { profileApi, profileQueryKeys } from '../api/profileApi';
import { localeOptions } from '../schemas';
import type { UserPreferences } from '../api/profileApi';

function PreferencesForm({ preferences }: { preferences: UserPreferences }): React.JSX.Element {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [locale, setLocale] = useState<string>(preferences.locale);
  const [emailEnabled, setEmailEnabled] = useState<boolean>(
    preferences.notificationPreferences.emailEnabled,
  );
  const [saved, setSaved] = useState(false);

  const updateMutation = useMutation({
    mutationFn: () =>
      profileApi.updatePreferences({
        locale: locale.trim(),
        notificationPreferences: { emailEnabled },
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(profileQueryKeys.preferences, updated);
      setSaved(true);
      toast({ title: 'Account settings saved', variant: 'success' });
    },
  });

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        updateMutation.mutate();
      }}
    >
      {updateMutation.isError ? (
        <Alert variant="error">{getErrorMessage(updateMutation.error)}</Alert>
      ) : null}
      {saved ? <Alert variant="success">Your preferences have been saved.</Alert> : null}

      <FormField
        label="Language / locale"
        htmlFor="account-locale"
        hint="Used for localized interface formatting."
      >
        <Select id="account-locale" value={locale} onChange={(event) => setLocale(event.target.value)}>
          {localeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          {!localeOptions.some((option) => option.value === locale) ? (
            <option value={locale}>{locale}</option>
          ) : null}
        </Select>
      </FormField>

      <div className="rounded-lg border border-slate-200 p-4">
        <Switch
          id="account-email-notifications"
          label="Email notifications"
          checked={emailEnabled}
          onChange={(event) => setEmailEnabled(event.target.checked)}
        />
        <p className="mt-1.5 text-xs text-slate-500">
          Receive email updates for album activity, comments, and shares.
        </p>
      </div>

      <div className="flex justify-end">
        <Button type="submit" loading={updateMutation.isPending}>
          Save preferences
        </Button>
      </div>
    </form>
  );
}

export function AccountSettingsPage(): React.JSX.Element {
  const { user, logoutAll } = useAuth();
  const navigate = useNavigate();

  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const preferencesQuery = useQuery({
    queryKey: profileQueryKeys.preferences,
    queryFn: profileApi.getPreferences,
  });

  async function handleLogoutAll(): Promise<void> {
    setLoggingOutAll(true);
    setLogoutError(null);
    try {
      await logoutAll();
      navigate(ROUTES.login, { replace: true });
    } catch (error) {
      setLogoutError(getErrorMessage(error, 'Unable to sign out of all sessions.'));
    } finally {
      setLoggingOutAll(false);
      setConfirmLogoutAll(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Account settings"
        description="Manage your sign-in details, language, and notification preferences."
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Account</CardTitle>
          <CardDescription>Your sign-in email address is managed by the Auth Service.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Email</dt>
              <dd className="mt-1 truncate text-sm font-medium text-slate-900">
                {user?.email ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">Status</dt>
              <dd className="mt-1 flex items-center gap-2 text-sm font-medium text-slate-900">
                {user?.emailVerified ? (
                  <Badge variant="success">Verified</Badge>
                ) : (
                  <Badge variant="warning">Unverified</Badge>
                )}
                <Badge variant="neutral">{user?.accountStatus ?? 'UNKNOWN'}</Badge>
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Preferences</CardTitle>
          <CardDescription>Language and email notification settings.</CardDescription>
        </CardHeader>
        <CardContent>
          {preferencesQuery.isLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-6 w-1/2" />
            </div>
          ) : preferencesQuery.isError ? (
            <ErrorState
              title="Unable to load preferences"
              message={getErrorMessage(preferencesQuery.error)}
              onRetry={() => void preferencesQuery.refetch()}
            />
          ) : preferencesQuery.data ? (
            <PreferencesForm preferences={preferencesQuery.data} />
          ) : null}
        </CardContent>
      </Card>

      <Card className="mt-6 border-rose-200">
        <CardHeader>
          <CardTitle className="text-rose-700">Sessions</CardTitle>
          <CardDescription>Sign out of every device where you are signed in.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-600">
            This immediately revokes every active session for your account.
          </p>
          <Button variant="danger" onClick={() => setConfirmLogoutAll(true)}>
            Sign out of all devices
          </Button>
        </CardContent>
      </Card>

      {logoutError ? (
        <Alert variant="error" className="mt-4">
          {logoutError}
        </Alert>
      ) : null}

      <ConfirmDialog
        open={confirmLogoutAll}
        title="Sign out of all devices?"
        description="Every active session, including this one, will be signed out."
        confirmLabel="Sign out everywhere"
        loading={loggingOutAll}
        onConfirm={() => void handleLogoutAll()}
        onClose={() => setConfirmLogoutAll(false)}
      />
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/shared/auth';
import { getErrorMessage } from '@/shared/types/api';
import { formatDate } from '@/shared/lib/format';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  Skeleton,
  Textarea,
  useToast,
} from '@/shared/ui';
import { profileApi, profileQueryKeys } from '../api/profileApi';
import { profileFormSchema, type ProfileFormValues } from '../schemas';

export function ProfilePage(): React.JSX.Element {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [saved, setSaved] = useState(false);

  const profileQuery = useQuery({
    queryKey: profileQueryKeys.own,
    queryFn: profileApi.getOwnProfile,
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: { displayName: '', bio: '' },
  });

  useEffect(() => {
    if (profileQuery.data) {
      reset({
        displayName: profileQuery.data.displayName ?? '',
        bio: profileQuery.data.bio ?? '',
      });
    }
  }, [profileQuery.data, reset]);

  const updateMutation = useMutation({
    mutationFn: (values: ProfileFormValues) =>
      profileApi.updateOwnProfile({
        displayName: values.displayName.trim() === '' ? null : values.displayName.trim(),
        bio: values.bio.trim() === '' ? null : values.bio.trim(),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(profileQueryKeys.own, updated);
      reset({
        displayName: updated.displayName ?? '',
        bio: updated.bio ?? '',
      });
      setSaved(true);
      toast({ title: 'Profile updated', variant: 'success' });
    },
  });

  const onSubmit = handleSubmit((values) => {
    setSaved(false);
    updateMutation.mutate(values);
  });

  if (profileQuery.isLoading) {
    return (
      <div>
        <PageHeader title="Profile" description="Manage how you appear across the gallery." />
        <Card>
          <CardContent className="space-y-4">
            <Skeleton className="h-16 w-16 rounded-full" />
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (profileQuery.isError) {
    return (
      <div>
        <PageHeader title="Profile" />
        <ErrorState
          title="Unable to load your profile"
          message={getErrorMessage(profileQuery.error)}
          onRetry={() => void profileQuery.refetch()}
        />
      </div>
    );
  }

  const profile = profileQuery.data;
  const displayLabel = profile?.displayName ?? user?.email ?? 'Account';

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Profile"
        description="Manage the public details shown alongside your photos and comments."
      />

      <Card className="mb-6">
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <Avatar name={displayLabel} size="lg" />
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-slate-900">{displayLabel}</h2>
            <p className="truncate text-sm text-slate-500">{user?.email}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {user?.role === 'ADMIN' ? <Badge variant="brand">Admin</Badge> : null}
              {user?.emailVerified ? (
                <Badge variant="success">Email verified</Badge>
              ) : (
                <Badge variant="warning">Email not verified</Badge>
              )}
              <Badge variant="neutral">Member since {formatDate(profile?.createdAt)}</Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Edit profile</CardTitle>
          <CardDescription>Your initials are shown as your avatar.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
            {updateMutation.isError ? (
              <Alert variant="error">{getErrorMessage(updateMutation.error)}</Alert>
            ) : null}
            {saved ? <Alert variant="success">Your profile has been saved.</Alert> : null}

            <FormField
              label="Display name"
              htmlFor="profile-display-name"
              error={errors.displayName?.message}
              hint="Up to 100 characters."
            >
              <Input
                id="profile-display-name"
                autoComplete="name"
                placeholder="Your name"
                invalid={Boolean(errors.displayName)}
                {...register('displayName')}
              />
            </FormField>

            <FormField
              label="Bio"
              htmlFor="profile-bio"
              error={errors.bio?.message}
              hint="Up to 500 characters."
            >
              <Textarea
                id="profile-bio"
                rows={5}
                placeholder="Tell others a little about yourself."
                invalid={Boolean(errors.bio)}
                {...register('bio')}
              />
            </FormField>

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!isDirty || updateMutation.isPending}
                onClick={() =>
                  reset({
                    displayName: profileQuery.data?.displayName ?? '',
                    bio: profileQuery.data?.bio ?? '',
                  })
                }
              >
                Reset
              </Button>
              <Button type="submit" loading={updateMutation.isPending} disabled={!isDirty}>
                Save changes
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

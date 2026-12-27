import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Link2, Pencil, Share2, Trash2 } from 'lucide-react';
import { formatDateTime } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  Pagination,
  Select,
  Skeleton,
  Tabs,
  useToast,
  type BadgeVariant,
} from '@/shared/ui';
import {
  sharingApi,
  sharingQueryKeys,
  type ShareDto,
  type ShareStatus,
  type ShareStatusFilter,
} from '../api/sharingApi';
import {
  updateShareSchema,
  type UpdateShareFormValues,
} from '../schemas/shareSchema';

const PAGE_SIZE = 10;

function statusVariant(status: ShareStatus): BadgeVariant {
  if (status === 'active') return 'success';
  if (status === 'expired') return 'warning';
  return 'danger';
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function resourceHref(share: ShareDto): string {
  return share.resourceType === 'ALBUM'
    ? ROUTES.albumDetails(share.resourceId)
    : ROUTES.mediaDetails(share.resourceId);
}

function EditShareDialog({
  share,
  onClose,
  onSave,
  loading,
}: {
  share: ShareDto | null;
  onClose: () => void;
  onSave: (values: { permission: ShareDto['permission']; expiresAt: string | null }) => void;
  loading: boolean;
}): React.JSX.Element {
  const form = useForm<UpdateShareFormValues>({
    resolver: zodResolver(updateShareSchema),
    defaultValues: {
      permission: share?.permission ?? 'VIEW',
      expiresAt: toDatetimeLocalValue(share?.expiresAt ?? null),
    },
  });

  useEffect(() => {
    if (share) {
      form.reset({
        permission: share.permission,
        expiresAt: toDatetimeLocalValue(share.expiresAt),
      });
    }
  }, [form, share]);

  return (
    <Dialog
      open={share !== null}
      onClose={onClose}
      title="Edit share"
      description="Update permission level or expiration time."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" form="edit-share-form" loading={loading}>
            Save changes
          </Button>
        </>
      }
    >
      <form
        id="edit-share-form"
        onSubmit={form.handleSubmit((values) =>
          onSave({
            permission: values.permission,
            expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null,
          }),
        )}
        className="space-y-4"
      >
        <FormField
          label="Permission"
          htmlFor="edit-share-permission"
          error={form.formState.errors.permission?.message}
        >
          <Select id="edit-share-permission" {...form.register('permission')}>
            <option value="VIEW">View only</option>
            <option value="COMMENT">View and comment</option>
            <option value="EDIT">Edit</option>
          </Select>
        </FormField>

        <FormField
          label="Expiration (optional)"
          htmlFor="edit-share-expires-at"
          hint="Leave blank to remove expiration."
          error={form.formState.errors.expiresAt?.message}
        >
          <Input
            id="edit-share-expires-at"
            type="datetime-local"
            invalid={Boolean(form.formState.errors.expiresAt)}
            {...form.register('expiresAt')}
          />
        </FormField>
      </form>
    </Dialog>
  );
}

export function SharedPage(): React.JSX.Element {
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>('outgoing');
  const [statusFilter, setStatusFilter] = useState<ShareStatusFilter>('active');
  const [page, setPage] = useState(1);
  const [editTarget, setEditTarget] = useState<ShareDto | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ShareDto | null>(null);

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const listParams = {
    status: statusFilter,
    page,
    pageSize: PAGE_SIZE,
    sortBy: 'createdAt' as const,
    sortOrder: 'desc' as const,
  };

  const sharesQuery = useQuery({
    queryKey:
      direction === 'outgoing'
        ? sharingQueryKeys.outgoing(listParams)
        : sharingQueryKeys.incoming(listParams),
    queryFn: () =>
      direction === 'outgoing'
        ? sharingApi.listOutgoing(listParams)
        : sharingApi.listIncoming(listParams),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      shareId: string;
      permission: ShareDto['permission'];
      expiresAt: string | null;
    }) =>
      sharingApi.updateShare(payload.shareId, {
        permission: payload.permission,
        expiresAt: payload.expiresAt,
      }),
    onSuccess: () => {
      setEditTarget(null);
      void queryClient.invalidateQueries({ queryKey: sharingQueryKeys.all });
      toast({ title: 'Share updated', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not update share',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (shareId: string) => sharingApi.revokeShare(shareId),
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: sharingQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Share revoked', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not revoke share',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const shares = sharesQuery.data?.data ?? [];
  const totalPages = sharesQuery.data?.meta.totalPages ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shared"
        description="Manage resources you have shared and items shared with you."
        actions={
          <Select
            aria-label="Filter shares by status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as ShareStatusFilter);
              setPage(1);
            }}
            className="w-36"
          >
            <option value="active">Active</option>
            <option value="expired">Expired</option>
            <option value="revoked">Revoked</option>
            <option value="all">All</option>
          </Select>
        }
      />

      <Tabs
        aria-label="Share direction"
        activeId={direction}
        onChange={(next) => {
          setDirection(next === 'incoming' ? 'incoming' : 'outgoing');
          setPage(1);
        }}
        tabs={[
          { id: 'outgoing', label: 'Shared by me' },
          { id: 'incoming', label: 'Shared with me' },
        ]}
      />

      {sharesQuery.isLoading ? (
        <Card>
          <CardContent className="space-y-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : sharesQuery.isError ? (
        <ErrorState
          title="Unable to load shares"
          message={getErrorMessage(sharesQuery.error)}
          onRetry={() => void sharesQuery.refetch()}
        />
      ) : shares.length === 0 ? (
        <EmptyState
          icon={<Share2 className="h-6 w-6" aria-hidden="true" />}
          title={
            direction === 'outgoing'
              ? 'No outgoing shares'
              : 'Nothing shared with you yet'
          }
          description={
            direction === 'outgoing'
              ? 'Open any photo or album and click Share to grant access.'
              : 'When another user shares a photo or album with you, it will appear here.'
          }
        />
      ) : (
        <>
          <Card>
            <ul className="divide-y divide-slate-100">
              {shares.map((share) => (
                <li
                  key={share.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="neutral">{share.resourceType}</Badge>
                      <Badge variant="brand">{share.permission}</Badge>
                      <Badge variant={statusVariant(share.status)}>{share.status}</Badge>
                      {share.isPublic ? (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Public link
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate font-mono text-xs text-slate-600">
                      Resource: {share.resourceId}
                    </p>
                    <p className="text-xs text-slate-500">
                      {direction === 'outgoing'
                        ? share.isPublic
                          ? 'Anyone with the link'
                          : `Recipient: ${share.recipientEmail ?? share.recipientUserId ?? '—'}`
                        : `Owner: ${share.ownerId}`}
                      {' · '}
                      Created {formatDateTime(share.createdAt)}
                      {share.expiresAt ? ` · Expires ${formatDateTime(share.expiresAt)}` : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Link
                      to={resourceHref(share)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Open
                    </Link>

                    {direction === 'outgoing' && share.status === 'active' ? (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setEditTarget(share)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setRevokeTarget(share)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Revoke
                        </Button>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
        </>
      )}

      <EditShareDialog
        share={editTarget}
        onClose={() => setEditTarget(null)}
        loading={updateMutation.isPending}
        onSave={(values) => {
          if (!editTarget) return;
          updateMutation.mutate({
            shareId: editTarget.id,
            permission: values.permission,
            expiresAt: values.expiresAt,
          });
        }}
      />

      <ConfirmDialog
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget.id);
        }}
        title="Revoke share"
        description="Anyone using this share grant or public link will immediately lose access."
        confirmLabel="Revoke"
        destructive
        loading={revokeMutation.isPending}
      />
    </div>
  );
}

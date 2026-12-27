import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, Link2, Users } from 'lucide-react';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Alert,
  Button,
  Dialog,
  FormField,
  Input,
  Select,
  useToast,
} from '@/shared/ui';
import {
  sharingApi,
  sharingQueryKeys,
  type CreateShareResult,
  type ShareResourceType,
} from '../api/sharingApi';
import { ShareQrCode } from './ShareQrCode';
import { shareFormSchema, type ShareFormValues } from '../schemas/shareSchema';

export interface ShareResourceDialogProps {
  open: boolean;
  onClose: () => void;
  resourceType: ShareResourceType;
  resourceId: string;
  resourceLabel?: string;
}

export function ShareResourceDialog({
  open,
  onClose,
  resourceType,
  resourceId,
  resourceLabel,
}: ShareResourceDialogProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [createdShare, setCreatedShare] = useState<CreateShareResult | null>(null);
  const [copied, setCopied] = useState(false);

  const form = useForm<ShareFormValues>({
    resolver: zodResolver(shareFormSchema),
    defaultValues: {
      mode: 'public',
      recipientEmail: '',
      permission: 'VIEW',
      expiresAt: '',
    },
  });

  const mode = useWatch({ control: form.control, name: 'mode' });

  useEffect(() => {
    if (open) {
      form.reset({
        mode: 'public',
        recipientEmail: '',
        permission: 'VIEW',
        expiresAt: '',
      });
    }
  }, [form, open]);

  function handleClose(): void {
    setCreatedShare(null);
    setCopied(false);
    onClose();
  }

  const createMutation = useMutation({
    mutationFn: (values: ShareFormValues) =>
      sharingApi.createShare({
        resourceType,
        resourceId,
        permission: values.permission,
        isPublic: values.mode === 'public',
        recipientEmail: values.mode === 'user' ? values.recipientEmail : undefined,
        expiresAt: values.expiresAt ? new Date(values.expiresAt).toISOString() : null,
      }),
    onSuccess: (result) => {
      setCreatedShare(result);
      void queryClient.invalidateQueries({ queryKey: sharingQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({
        title: result.isPublic ? 'Public share link created' : 'Shared with user',
        variant: 'success',
      });
    },
    onError: (err) => {
      toast({
        title: 'Could not create share',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const shareUrl =
    createdShare?.shareToken && typeof window !== 'undefined'
      ? `${window.location.origin}${ROUTES.publicShare(createdShare.shareToken)}`
      : createdShare?.shareToken
        ? ROUTES.publicShare(createdShare.shareToken)
        : null;

  async function handleCopyUrl(): Promise<void> {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast({ title: 'Share link copied', variant: 'success' });
    } catch {
      toast({
        title: 'Could not copy automatically',
        description: 'Select the link manually and copy it.',
        variant: 'info',
      });
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={`Share ${resourceType === 'ALBUM' ? 'album' : 'media'}`}
      description={
        resourceLabel
          ? `Grant access to "${resourceLabel}".`
          : 'Create a direct user share or a public link.'
      }
      footer={
        createdShare ? (
          <Button onClick={handleClose}>Done</Button>
        ) : (
          <>
            <Button variant="outline" onClick={handleClose} disabled={createMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" form="create-share-form" loading={createMutation.isPending}>
              Create share
            </Button>
          </>
        )
      }
    >
      {createdShare ? (
        <div className="space-y-4">
          {shareUrl ? (
            <>
              <Alert variant="warning" title="Copy this link now — it will only be shown once">
                For security reasons, we only store a hash of the share token. You will not be
                able to view this link again after closing this dialog.
              </Alert>

              <FormField label="Public share URL" htmlFor="generated-share-url">
                <div className="flex gap-2">
                  <Input
                    id="generated-share-url"
                    readOnly
                    value={shareUrl}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleCopyUrl()}
                    className="shrink-0"
                  >
                    {copied ? (
                      <>
                        <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </Button>
                </div>
              </FormField>

              <ShareQrCode
                url={shareUrl}
                label={`QR code for shared ${resourceType.toLowerCase()}`}
                downloadFilename={`share-${resourceType.toLowerCase()}-qr.png`}
              />
            </>
          ) : (
            <Alert variant="success" title="Share created">
              The recipient can now access this {resourceType.toLowerCase()} with{' '}
              <strong>{createdShare.permission}</strong> permission from their Shared page.
            </Alert>
          )}
        </div>
      ) : (
        <form
          id="create-share-form"
          onSubmit={form.handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4"
        >
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-slate-700">Share type</legend>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => form.setValue('mode', 'public', { shouldValidate: true })}
                aria-pressed={mode === 'public'}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  mode === 'public'
                    ? 'border-brand-600 bg-brand-50 text-brand-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Link2 className="h-4 w-4" aria-hidden="true" />
                Public link
              </button>
              <button
                type="button"
                onClick={() => form.setValue('mode', 'user', { shouldValidate: true })}
                aria-pressed={mode === 'user'}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                  mode === 'user'
                    ? 'border-brand-600 bg-brand-50 text-brand-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                Specific user
              </button>
            </div>
          </fieldset>

          {mode === 'user' ? (
            <FormField
              label="Recipient email"
              htmlFor="share-recipient-email"
              required
              hint="Enter the email address of the person you want to share with."
              error={form.formState.errors.recipientEmail?.message}
            >
              <Input
                id="share-recipient-email"
                type="email"
                autoComplete="email"
                placeholder="name@example.com"
                invalid={Boolean(form.formState.errors.recipientEmail)}
                {...form.register('recipientEmail')}
              />
            </FormField>
          ) : null}

          <FormField
            label="Permission"
            htmlFor="share-permission"
            error={form.formState.errors.permission?.message}
          >
            <Select
              id="share-permission"
              invalid={Boolean(form.formState.errors.permission)}
              {...form.register('permission')}
            >
              <option value="VIEW">View only</option>
              <option value="COMMENT">View and comment</option>
              <option value="EDIT">Edit</option>
            </Select>
          </FormField>

          <FormField
            label="Expiration (optional)"
            htmlFor="share-expires-at"
            hint="Leave blank for a share that does not expire."
            error={form.formState.errors.expiresAt?.message}
          >
            <Input
              id="share-expires-at"
              type="datetime-local"
              invalid={Boolean(form.formState.errors.expiresAt)}
              {...form.register('expiresAt')}
            />
          </FormField>
        </form>
      )}
    </Dialog>
  );
}

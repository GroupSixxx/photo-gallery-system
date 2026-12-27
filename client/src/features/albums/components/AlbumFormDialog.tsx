import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  Dialog,
  FormField,
  Input,
  Select,
  Textarea,
} from '@/shared/ui';
import { ALBUM_PURPOSE_OPTIONS, type AlbumPurpose } from '../api/albumsApi';
import { albumFormSchema, type AlbumFormValues } from '../schemas/albumSchema';

export interface AlbumFormDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: {
    title: string;
    description: string | null;
    purpose: AlbumPurpose;
  }) => Promise<void> | void;
  mode: 'create' | 'edit';
  initialValues?: {
    title: string;
    description: string | null;
    purpose?: AlbumPurpose;
  };
  loading?: boolean;
}

export function AlbumFormDialog({
  open,
  onClose,
  onSubmit,
  mode,
  initialValues,
  loading = false,
}: AlbumFormDialogProps): React.JSX.Element {
  const form = useForm<AlbumFormValues>({
    resolver: zodResolver(albumFormSchema),
    defaultValues: {
      title: initialValues?.title ?? '',
      description: initialValues?.description ?? '',
      purpose: initialValues?.purpose ?? 'OTHER',
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        title: initialValues?.title ?? '',
        description: initialValues?.description ?? '',
        purpose: initialValues?.purpose ?? 'OTHER',
      });
    }
  }, [form, initialValues?.description, initialValues?.purpose, initialValues?.title, open]);

  const titleId = `album-title-${mode}`;
  const descriptionId = `album-description-${mode}`;
  const purposeId = `album-purpose-${mode}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Create album' : 'Edit album'}
      description={
        mode === 'create'
          ? 'Organize related photos by purpose into a shared collection.'
          : 'Update the title, purpose, or description of this album.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" form={`album-form-${mode}`} loading={loading}>
            {mode === 'create' ? 'Create album' : 'Save changes'}
          </Button>
        </>
      }
    >
      <form
        id={`album-form-${mode}`}
        onSubmit={form.handleSubmit((values) =>
          onSubmit({
            title: values.title,
            description: values.description.trim().length > 0 ? values.description.trim() : null,
            purpose: values.purpose,
          }),
        )}
        className="space-y-4"
      >
        <FormField
          label="Title"
          htmlFor={titleId}
          required
          error={form.formState.errors.title?.message}
        >
          <Input
            id={titleId}
            placeholder="e.g. Summer Trip 2026"
            maxLength={120}
            invalid={Boolean(form.formState.errors.title)}
            {...form.register('title')}
          />
        </FormField>

        <FormField
          label="Purpose"
          htmlFor={purposeId}
          error={form.formState.errors.purpose?.message}
        >
          <Select
            id={purposeId}
            invalid={Boolean(form.formState.errors.purpose)}
            {...form.register('purpose')}
          >
            {ALBUM_PURPOSE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField
          label="Description"
          htmlFor={descriptionId}
          hint="Optional. Up to 2,000 characters."
          error={form.formState.errors.description?.message}
        >
          <Textarea
            id={descriptionId}
            rows={4}
            placeholder="Add context about this album…"
            maxLength={2000}
            invalid={Boolean(form.formState.errors.description)}
            {...form.register('description')}
          />
        </FormField>
      </form>
    </Dialog>
  );
}

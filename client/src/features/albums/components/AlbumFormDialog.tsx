import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  Dialog,
  FormField,
  Input,
  Textarea,
} from '@/shared/ui';
import { albumFormSchema, type AlbumFormValues } from '../schemas/albumSchema';

export interface AlbumFormDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: { title: string; description: string | null }) => Promise<void> | void;
  mode: 'create' | 'edit';
  initialValues?: { title: string; description: string | null };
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
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        title: initialValues?.title ?? '',
        description: initialValues?.description ?? '',
      });
    }
  }, [form, initialValues?.description, initialValues?.title, open]);

  const titleId = `album-title-${mode}`;
  const descriptionId = `album-description-${mode}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Create album' : 'Edit album'}
      description={
        mode === 'create'
          ? 'Organize related photos into a shared collection.'
          : 'Update the title or description of this album.'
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

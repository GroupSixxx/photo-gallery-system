import { useState } from 'react';
import { Button, Dialog, FormField, Input } from '@/shared/ui';

export interface MediaEditDialogProps {
  open: boolean;
  onClose: () => void;
  initialFilename: string;
  onSubmit: (originalFilename: string) => Promise<void> | void;
  loading?: boolean;
}

export function MediaEditDialog(props: MediaEditDialogProps): React.JSX.Element | null {
  if (!props.open) {
    return null;
  }
  return <MediaEditDialogContent {...props} />;
}

function MediaEditDialogContent({
  open,
  onClose,
  initialFilename,
  onSubmit,
  loading = false,
}: MediaEditDialogProps): React.JSX.Element {
  const [filename, setFilename] = useState(initialFilename);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = filename.trim();
    if (!trimmed) {
      setError('Filename is required.');
      return;
    }
    if (trimmed.length > 200) {
      setError('Filename must be at most 200 characters.');
      return;
    }
    setError(null);
    void onSubmit(trimmed);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit photo details"
      description="Update the display filename shown in the gallery and shared views."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" form="edit-media-form" loading={loading}>
            Save changes
          </Button>
        </>
      }
    >
      <form id="edit-media-form" onSubmit={handleSubmit} className="space-y-4">
        <FormField label="Filename" htmlFor="edit-media-filename" required error={error ?? undefined}>
          <Input
            id="edit-media-filename"
            value={filename}
            maxLength={200}
            invalid={Boolean(error)}
            onChange={(event) => setFilename(event.target.value)}
          />
        </FormField>
      </form>
    </Dialog>
  );
}

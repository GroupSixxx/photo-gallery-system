import { useState } from 'react';
import { Check, Images } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { getErrorMessage } from '@/shared/types/api';
import {
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Pagination,
  Skeleton,
} from '@/shared/ui';
import type { MediaItemDto } from '../api/mediaApi';
import { useMediaList } from '../hooks/useMedia';
import { AuthMediaImage } from './AuthMediaImage';

export interface MediaPickerDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (selectedMediaIds: string[]) => Promise<void> | void;
  excludeMediaIds?: string[];
  confirmLabel?: string;
  isSubmitting?: boolean;
}

const PICKER_PAGE_SIZE = 12;

export function MediaPickerDialog({
  open,
  onClose,
  onConfirm,
  excludeMediaIds = [],
  confirmLabel = 'Add selected',
  isSubmitting = false,
}: MediaPickerDialogProps): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const excludedSet = new Set(excludeMediaIds);
  const mediaQuery = useMediaList({ page, limit: PICKER_PAGE_SIZE });

  function toggleSelection(mediaId: string): void {
    setSelectedIds((prev) =>
      prev.includes(mediaId) ? prev.filter((id) => id !== mediaId) : [...prev, mediaId],
    );
  }

  async function handleConfirm(): Promise<void> {
    if (selectedIds.length === 0) return;
    await onConfirm(selectedIds);
    setSelectedIds([]);
  }

  function handleClose(): void {
    setSelectedIds([]);
    onClose();
  }

  const items: MediaItemDto[] = mediaQuery.data?.data ?? [];
  const totalPages = mediaQuery.data?.meta.totalPages ?? 0;

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      size="lg"
      title="Select media"
      description="Choose photos from your library to add to this album."
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleConfirm()}
              disabled={selectedIds.length === 0}
              loading={isSubmitting}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      }
    >
      {mediaQuery.isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="aspect-square w-full rounded-lg" />
          ))}
        </div>
      ) : mediaQuery.isError ? (
        <ErrorState
          title="Unable to load media"
          message={getErrorMessage(mediaQuery.error)}
          onRetry={() => void mediaQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Images className="h-6 w-6" aria-hidden="true" />}
          title="No media items yet"
          description="Upload images in your gallery first, then add them to an album."
        />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {items.map((item) => {
              const alreadyAdded = excludedSet.has(item.mediaId);
              const attachable = item.status === 'READY' || item.status === 'PENDING' || item.status === 'PROCESSING';
              const disabled = alreadyAdded || !attachable;
              const selected = selectedIds.includes(item.mediaId);

              return (
                <button
                  key={item.mediaId}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggleSelection(item.mediaId)}
                  aria-pressed={selected}
                  className={cn(
                    'group relative overflow-hidden rounded-lg border text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
                    selected
                      ? 'border-brand-600 ring-2 ring-brand-500'
                      : 'border-slate-200 hover:border-slate-400',
                    disabled && 'cursor-not-allowed opacity-55',
                  )}
                >
                  <div className="aspect-square w-full overflow-hidden bg-slate-100">
                    <AuthMediaImage
                      mediaId={item.mediaId}
                      alt={item.originalFilename}
                      variant="thumbnail"
                      status={item.status}
                    />
                  </div>
                  <div className="truncate px-2 py-1.5 text-xs font-medium text-slate-700">
                    {item.originalFilename}
                  </div>
                  {alreadyAdded ? (
                    <span className="absolute inset-x-2 top-2 rounded bg-slate-900/80 px-1.5 py-0.5 text-center text-[11px] font-medium text-white">
                      Already in album
                    </span>
                  ) : selected ? (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-white shadow">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  ) : null}
                  {!alreadyAdded && item.status === 'FAILED' ? (
                    <span className="absolute inset-x-2 top-2 rounded bg-red-700/90 px-1.5 py-0.5 text-center text-[11px] font-medium text-white">
                      Processing failed
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
        </div>
      )}
    </Dialog>
  );
}

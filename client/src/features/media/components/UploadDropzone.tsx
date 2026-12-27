import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  UploadCloud,
  X,
} from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { formatBytes } from '@/shared/lib/format';
import { getErrorMessage } from '@/shared/types/api';
import { Button, IconButton } from '@/shared/ui';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  mediaApi,
  validateUploadFile,
  type MediaItemDto,
} from '../api/mediaApi';

type UploadQueueStatus = 'queued' | 'uploading' | 'done' | 'failed' | 'cancelled';

interface UploadQueueItem {
  id: string;
  file: File;
  status: UploadQueueStatus;
  progress: number;
  error: string | null;
  uploaded?: MediaItemDto;
}

export interface UploadDropzoneProps {
  originAlbumId?: string;
  onUploaded?: (item: MediaItemDto) => void;
  onAllComplete?: (items: MediaItemDto[]) => void;
  className?: string;
}

let queueIdCounter = 0;
function nextQueueId(): string {
  queueIdCounter += 1;
  return `upload-${queueIdCounter}`;
}

export function UploadDropzone({
  originAlbumId,
  onUploaded,
  onAllComplete,
  className,
}: UploadDropzoneProps): React.JSX.Element {
  const [items, setItems] = useState<UploadQueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const uploadedBatchRef = useRef<MediaItemDto[]>([]);

  useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
    };
  }, []);

  const updateItem = useCallback(
    (id: string, patch: Partial<UploadQueueItem>): void => {
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    },
    [],
  );

  const startUpload = useCallback(
    async (entry: UploadQueueItem): Promise<void> => {
      const controller = new AbortController();
      controllersRef.current.set(entry.id, controller);
      updateItem(entry.id, { status: 'uploading', progress: 0, error: null });

      try {
        const uploaded = await mediaApi.uploadMediaWithProgress({
          file: entry.file,
          originAlbumId,
          signal: controller.signal,
          onProgress: ({ percent }) => {
            updateItem(entry.id, { progress: percent });
          },
        });
        controllersRef.current.delete(entry.id);
        updateItem(entry.id, { status: 'done', progress: 100, uploaded, error: null });
        uploadedBatchRef.current.push(uploaded);
        onUploaded?.(uploaded);
      } catch (err) {
        controllersRef.current.delete(entry.id);
        if (err instanceof DOMException && err.name === 'AbortError') {
          updateItem(entry.id, { status: 'cancelled', error: 'Upload cancelled.' });
          return;
        }
        updateItem(entry.id, {
          status: 'failed',
          error: getErrorMessage(err, 'Upload failed.'),
        });
      } finally {
        if (controllersRef.current.size === 0 && uploadedBatchRef.current.length > 0) {
          const completed = [...uploadedBatchRef.current];
          uploadedBatchRef.current = [];
          onAllComplete?.(completed);
        }
      }
    },
    [onAllComplete, onUploaded, originAlbumId, updateItem],
  );

  const enqueueFiles = useCallback(
    (fileList: FileList | File[]): void => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const newEntries: UploadQueueItem[] = files.map((file) => {
        const validationError = validateUploadFile(file);
        return {
          id: nextQueueId(),
          file,
          status: validationError ? 'failed' : 'queued',
          progress: 0,
          error: validationError,
        };
      });

      setItems((prev) => [...newEntries, ...prev]);

      for (const entry of newEntries) {
        if (entry.status === 'queued') {
          void startUpload(entry);
        }
      }
    },
    [startUpload],
  );

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>): void {
    if (event.target.files) {
      enqueueFiles(event.target.files);
      event.target.value = '';
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setIsDragging(false);
    if (event.dataTransfer.files?.length > 0) {
      enqueueFiles(event.dataTransfer.files);
    }
  }

  function handleCancel(id: string): void {
    const controller = controllersRef.current.get(id);
    if (controller) {
      controller.abort();
    } else {
      updateItem(id, { status: 'cancelled', error: 'Upload cancelled.' });
    }
  }

  function handleRetry(entry: UploadQueueItem): void {
    const validationError = validateUploadFile(entry.file);
    if (validationError) {
      updateItem(entry.id, { status: 'failed', error: validationError });
      return;
    }
    void startUpload(entry);
  }

  function handleRemove(id: string): void {
    controllersRef.current.get(id)?.abort();
    controllersRef.current.delete(id);
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  function handleClearCompleted(): void {
    setItems((prev) => prev.filter((item) => item.status !== 'done'));
  }

  const doneCount = items.filter((item) => item.status === 'done').length;
  const activeCount = items.filter(
    (item) => item.status === 'queued' || item.status === 'uploading',
  ).length;
  const failedCount = items.filter(
    (item) => item.status === 'failed' || item.status === 'cancelled',
  ).length;

  return (
    <div className={cn('space-y-4', className)}>
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'flex flex-col items-center justify-center rounded-[2rem] border-2 border-dashed px-6 py-12 text-center transition-colors',
          isDragging
            ? 'border-brand-500 bg-brand-50'
            : 'border-brand-200 bg-brand-50/50 hover:border-brand-400',
        )}
      >
        <UploadCloud
          className={cn('h-16 w-16 rounded-3xl bg-white p-3.5 shadow-gallery', isDragging ? 'text-brand-600' : 'text-brand-700')}
          aria-hidden="true"
        />
        <p className="mt-3 text-sm font-medium text-slate-900">
          Drag and drop images here, or browse from your device
        </p>
        <p className="mt-1 text-xs text-slate-500">JPEG, PNG, or WebP up to 20 MB each</p>
        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_IMAGE_MIME_TYPES.join(',')}
          multiple
          onChange={handleFileInputChange}
          className="sr-only"
          aria-label="Choose image files to upload"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-4"
          onClick={() => inputRef.current?.click()}
        >
          Select files
        </Button>
      </div>

      {items.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span aria-live="polite">
              {doneCount} uploaded
              {activeCount > 0 ? ` · ${activeCount} uploading` : ''}
              {failedCount > 0 ? ` · ${failedCount} failed` : ''}
            </span>
            {doneCount > 0 ? (
              <button
                type="button"
                onClick={handleClearCompleted}
                className="font-medium text-brand-700 hover:underline"
              >
                Clear completed
              </button>
            ) : null}
          </div>

          <ul className="divide-y divide-gallery-border overflow-hidden rounded-2xl border border-gallery-border bg-white">
            {items.map((entry) => {
              const isRetryable =
                (entry.status === 'failed' || entry.status === 'cancelled') &&
                validateUploadFile(entry.file) === null;

              return (
                <li key={entry.id} className="space-y-2 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {entry.file.name}
                      </p>
                      <p className="text-xs text-slate-500">{formatBytes(entry.file.size)}</p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {entry.status === 'done' ? (
                        <CheckCircle2
                          className="h-4 w-4 text-emerald-600"
                          aria-label="Uploaded"
                        />
                      ) : null}
                      {entry.status === 'failed' || entry.status === 'cancelled' ? (
                        <AlertCircle
                          className="h-4 w-4 text-red-600"
                          aria-label="Upload failed"
                        />
                      ) : null}
                      {isRetryable ? (
                        <IconButton
                          label={`Retry uploading ${entry.file.name}`}
                          size="sm"
                          onClick={() => handleRetry(entry)}
                        >
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        </IconButton>
                      ) : null}
                      {entry.status === 'uploading' || entry.status === 'queued' ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleCancel(entry.id)}
                        >
                          Cancel
                        </Button>
                      ) : (
                        <IconButton
                          label={`Remove ${entry.file.name} from queue`}
                          size="sm"
                          onClick={() => handleRemove(entry.id)}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </IconButton>
                      )}
                    </div>
                  </div>

                  {entry.status === 'uploading' || entry.status === 'queued' ? (
                    <div className="space-y-1">
                      <div
                        role="progressbar"
                        aria-label={`Upload progress for ${entry.file.name}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={entry.progress}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200"
                      >
                        <div
                          className="h-full bg-brand-600 transition-all"
                          style={{ width: `${entry.progress}%` }}
                        />
                      </div>
                      <p className="text-right text-xs text-slate-500">{entry.progress}%</p>
                    </div>
                  ) : null}

                  {entry.error ? (
                    <p className="text-xs text-red-600" role="alert">
                      {entry.error}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

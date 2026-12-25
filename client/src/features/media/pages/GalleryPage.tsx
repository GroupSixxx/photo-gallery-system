import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Images, RefreshCw, Upload } from 'lucide-react';
import { getErrorMessage } from '@/shared/types/api';
import { useAuth } from '@/shared/auth';
import {
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  SkeletonCard,
  Tabs,
  useToast,
} from '@/shared/ui';
import { mediaQueryKeys, type MediaItemDto, type MediaStatus } from '../api/mediaApi';
import { MediaCard } from '../components/MediaCard';
import { MediaLightbox } from '../components/MediaLightbox';
import { UploadDropzone } from '../components/UploadDropzone';
import { useDeleteMedia, useMediaList } from '../hooks/useMedia';

const PAGE_SIZE = 20;

type StatusTabId = 'ALL' | MediaStatus;

const STATUS_TABS: Array<{ id: StatusTabId; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'READY', label: 'Ready' },
  { id: 'PROCESSING', label: 'Processing' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'FAILED', label: 'Failed' },
];

export function GalleryPage(): React.JSX.Element {
  const [activeStatus, setActiveStatus] = useState<StatusTabId>('ALL');
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaItemDto | null>(null);
  const { user } = useAuth();
  const { toast } = useToast();
  const deleteMutation = useDeleteMedia();
  const queryClient = useQueryClient();

  const statusFilter: MediaStatus | undefined =
    activeStatus === 'ALL' ? undefined : activeStatus;

  const mediaQuery = useMediaList({
    page,
    limit: PAGE_SIZE,
    status: statusFilter,
  });

  const items = mediaQuery.data?.data ?? [];
  const totalPages = mediaQuery.data?.meta.totalPages ?? 0;

  function handleStatusChange(next: string): void {
    setActiveStatus(next as StatusTabId);
    setPage(1);
  }

  function handleUploaded(): void {
    void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.lists() });
    void queryClient.invalidateQueries({ queryKey: ['reporting'] });
  }

  function handleDelete(): void {
    if (!deleteTarget) return;
    deleteMutation.mutate(deleteTarget.mediaId, {
      onSuccess: () => {
        setDeleteTarget(null);
        if (items.length === 1 && page > 1) setPage(page - 1);
        toast({ title: 'Media deleted', variant: 'success' });
      },
      onError: (error) => toast({ title: 'Could not delete media', description: getErrorMessage(error), variant: 'error' }),
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        className="gallery-intro rounded-[2rem] border border-brand-100 p-6 sm:p-8"
        title="Gallery"
        description="Upload, preview, and manage your photos."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void mediaQuery.refetch()}
              loading={mediaQuery.isFetching}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
            <Button size="sm" onClick={() => setUploadOpen(true)}>
              <Upload className="h-4 w-4" aria-hidden="true" />
              Upload
            </Button>
          </>
        }
      />

      <Tabs
        aria-label="Filter media by processing status"
        tabs={STATUS_TABS}
        activeId={activeStatus}
        onChange={handleStatusChange}
      />

      {mediaQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : mediaQuery.isError ? (
        <ErrorState
          title="Unable to load gallery"
          message={getErrorMessage(mediaQuery.error)}
          onRetry={() => void mediaQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Images className="h-6 w-6" aria-hidden="true" />}
          title={
            activeStatus === 'ALL'
              ? 'Your gallery is empty'
              : `No ${activeStatus.toLowerCase()} media items`
          }
          description={
            activeStatus === 'ALL'
              ? 'Upload JPEG, PNG, or WebP photos to get started.'
              : 'Try switching status filters or uploading a new image.'
          }
          action={
            activeStatus === 'ALL' ? (
              <Button onClick={() => setUploadOpen(true)}>
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload photos
              </Button>
            ) : (
              <Button variant="outline" onClick={() => handleStatusChange('ALL')}>
                Show all media
              </Button>
            )
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((item, index) => (
              <MediaCard
                key={item.mediaId}
                media={item}
                onPreview={() => setLightboxIndex(index)}
                onDelete={user?.id === item.ownerId ? setDeleteTarget : undefined}
              />
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
            className="pt-2"
          />
        </>
      )}

      <Dialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload images"
        description="Add one or more JPEG, PNG, or WebP photos to your library."
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setUploadOpen(false)}>
            Done
          </Button>
        }
      >
        <UploadDropzone onUploaded={handleUploaded} />
      </Dialog>

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="Delete media item"
        description={`Delete "${deleteTarget?.originalFilename ?? ''}"? This action cannot be undone.`}
        confirmLabel="Delete media"
        loading={deleteMutation.isPending}
      />

      <MediaLightbox
        items={items.map((item) => ({
          mediaId: item.mediaId,
          title: item.originalFilename,
          status: item.status,
        }))}
        currentIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onNavigate={setLightboxIndex}
      />
    </div>
  );
}

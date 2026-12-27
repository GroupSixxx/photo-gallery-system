import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Download, Maximize2, Pencil, Share2, Trash2 } from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { formatBytes, formatDateTime } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Alert,
  Breadcrumbs,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  Skeleton,
  useToast,
} from '@/shared/ui';
import { CommentSection } from '@/features/comments';
import { ShareResourceDialog } from '@/features/sharing';
import { useSharedCommentDisplay } from '@/features/sharing/hooks/useSharedCommentDisplay';
import { mediaApi } from '../api/mediaApi';
import { AuthMediaImage } from '../components/AuthMediaImage';
import { MediaEditDialog } from '../components/MediaEditDialog';
import { MediaLightbox } from '../components/MediaLightbox';
import { MediaStatusBadge } from '../components/MediaStatusBadge';
import { useDeleteMedia, useMediaDetail, useUpdateMedia } from '../hooks/useMedia';

export function MediaDetailPage(): React.JSX.Element {
  const { mediaId } = useParams<{ mediaId: string }>();
  const [searchParams] = useSearchParams();
  const albumIdParam = searchParams.get('albumId') ?? undefined;
  const shareAlbumId =
    albumIdParam &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(albumIdParam)
      ? albumIdParam.toLowerCase()
      : undefined;
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toast } = useToast();

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const mediaQuery = useMediaDetail(mediaId, { shareAlbumId });
  const deleteMutation = useDeleteMedia();
  const updateMutation = useUpdateMedia();

  const media = mediaQuery.data;
  const isOwner = Boolean(media && user && media.ownerId === user.id);
  const effectivePermission =
    media?.effectivePermission ?? (isOwner ? 'EDIT' : 'VIEW');
  const canEdit = isOwner || effectivePermission === 'EDIT';
  const canComment = useSharedCommentDisplay('MEDIA', media?.mediaId, media?.effectivePermission, isOwner);

  function handleConfirmEdit(originalFilename: string): void {
    if (!media) return;
    updateMutation.mutate(
      { mediaId: media.mediaId, originalFilename, shareAlbumId },
      {
        onSuccess: () => {
          toast({ title: 'Photo details updated', variant: 'success' });
          setEditOpen(false);
        },
        onError: (err) => {
          toast({
            title: 'Could not update media',
            description: getErrorMessage(err),
            variant: 'error',
          });
        },
      },
    );
  }

  function handleConfirmDelete(): void {
    if (!media) return;
    deleteMutation.mutate(media.mediaId, {
      onSuccess: () => {
        toast({ title: 'Media deleted', variant: 'success' });
        setDeleteOpen(false);
        void navigate(ROUTES.gallery);
      },
      onError: (err) => {
        toast({
          title: 'Could not delete media',
          description: getErrorMessage(err),
          variant: 'error',
        });
      },
    });
  }

  if (mediaQuery.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="aspect-[16/9] w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }

  if (mediaQuery.isError || !media) {
    return (
      <ErrorState
        title="Unable to load media item"
        message={getErrorMessage(mediaQuery.error, 'This image could not be found.')}
        onRetry={() => void mediaQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: 'Gallery', to: ROUTES.gallery },
          { label: media.originalFilename },
        ]}
      />

      <PageHeader
        title={media.originalFilename}
        description={`Uploaded ${formatDateTime(media.createdAt)}`}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setLightboxOpen(true)}
            >
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
              View fullscreen
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  const blob = await mediaApi.fetchMediaBlob(media.mediaId, {
                    shareAlbumId,
                    download: true,
                  });
                  const url = URL.createObjectURL(blob);
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = media.originalFilename;
                  link.click();
                  URL.revokeObjectURL(url);
                } catch (err) {
                  toast({
                    title: 'Download failed',
                    description: getErrorMessage(err),
                    variant: 'error',
                  });
                }
              }}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download
            </Button>
            {canEdit ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditOpen(true)}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {isOwner ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShareOpen(true)}
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  Share
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {media.status === 'FAILED' ? (
        <Alert variant="error" title="Processing failed">
          {media.errorCode
            ? `Error code: ${media.errorCode}. You can delete this file and try uploading again.`
            : 'Background image processing failed. You can delete this file and try uploading again.'}
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              aria-label={`Open ${media.originalFilename} in fullscreen lightbox`}
            >
              <AuthMediaImage
                mediaId={media.mediaId}
                alt={media.originalFilename}
                variant="display"
                status={media.status}
                shareAlbumId={shareAlbumId}
                className="aspect-[16/10] w-full bg-slate-900"
                imgClassName="object-contain"
              />
            </button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <MediaStatusBadge status={media.status} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="text-slate-500">Format</dt>
                <dd className="font-medium text-slate-900">{media.mimeType}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="text-slate-500">Dimensions</dt>
                <dd className="font-medium text-slate-900">
                  {media.width} × {media.height} px
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="text-slate-500">Original size</dt>
                <dd className="font-medium text-slate-900">{formatBytes(media.sizeBytes)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2">
                <dt className="text-slate-500">Processed</dt>
                <dd className="text-right font-medium text-slate-900">
                  {media.processedAt ? formatDateTime(media.processedAt) : '—'}
                </dd>
              </div>
            </dl>

            {media.variants.length > 0 ? (
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Generated variants
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                  {media.variants.map((variant) => (
                    <li
                      key={variant.variant}
                      className="flex items-center justify-between rounded-md bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="font-medium capitalize text-slate-800">
                        {variant.variant}
                      </span>
                      <span>
                        {variant.width}×{variant.height} · {formatBytes(variant.sizeBytes)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <CommentSection
        targetType="MEDIA"
        targetId={media.mediaId}
        shareAlbumId={shareAlbumId}
        readOnly={!canComment}
      />

      <MediaEditDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        initialFilename={media.originalFilename}
        onSubmit={handleConfirmEdit}
        loading={updateMutation.isPending}
      />

      <ShareResourceDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        resourceType="MEDIA"
        resourceId={media.mediaId}
        resourceLabel={media.originalFilename}
      />

      <MediaLightbox
        items={[
          {
            mediaId: media.mediaId,
            title: media.originalFilename,
            status: media.status,
          },
        ]}
        shareAlbumId={shareAlbumId}
        currentIndex={lightboxOpen ? 0 : null}
        onClose={() => setLightboxOpen(false)}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleConfirmDelete}
        title="Delete media item"
        description={`Are you sure you want to delete "${media.originalFilename}"? This action cannot be undone.`}
        confirmLabel="Delete"
        destructive
        loading={deleteMutation.isPending}
      />
    </div>
  );
}

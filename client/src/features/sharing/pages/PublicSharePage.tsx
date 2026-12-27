import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Download, Images, Link2Off, Maximize2, Pencil, Plus, QrCode } from 'lucide-react';
import { AlbumFormDialog, albumsApi, formatAlbumPurpose } from '@/features/albums';
import { CommentSection } from '@/features/comments';
import {
  AuthMediaImage,
  MediaEditDialog,
  MediaLightbox,
  MediaPickerDialog,
  mediaApi,
} from '@/features/media';
import { ApiError } from '@/shared/api';
import { useAuth } from '@/shared/auth';
import { formatBytes, formatDateTime } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Pagination,
  Skeleton,
  useToast,
} from '@/shared/ui';
import { sharingApi, sharingQueryKeys } from '../api/sharingApi';
import { ShareQrCode } from '../components/ShareQrCode';

const ALBUM_MEDIA_PAGE_SIZE = 24;

export function PublicSharePage(): React.JSX.Element {
  const { token } = useParams<{ token: string }>();
  const { isAuthenticated } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [albumPage, setAlbumPage] = useState(1);
  const [editAlbumOpen, setEditAlbumOpen] = useState(false);
  const [editMediaOpen, setEditMediaOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showQr, setShowQr] = useState(false);

  const resolveQuery = useQuery({
    queryKey: sharingQueryKeys.publicResolve(token ?? ''),
    queryFn: () => sharingApi.resolvePublicShare(token!),
    enabled: Boolean(token),
    retry: false,
  });

  const resolved = resolveQuery.data;

  const mediaDetailQuery = useQuery({
    queryKey: ['media', 'public-share', resolved?.resourceId, token],
    queryFn: () => mediaApi.getMedia(resolved!.resourceId, { shareToken: token }),
    enabled: Boolean(resolved && resolved.resourceType === 'MEDIA' && token),
    retry: false,
  });

  const albumDetailQuery = useQuery({
    queryKey: ['albums', 'public-share', resolved?.resourceId, token],
    queryFn: () => albumsApi.getAlbum(resolved!.resourceId, { shareToken: token }),
    enabled: Boolean(resolved && resolved.resourceType === 'ALBUM' && token),
    retry: false,
  });

  const albumMediaQuery = useQuery({
    queryKey: ['albums', 'public-share-media', resolved?.resourceId, token, albumPage],
    queryFn: () =>
      albumsApi.listAlbumMedia(resolved!.resourceId, {
        page: albumPage,
        pageSize: ALBUM_MEDIA_PAGE_SIZE,
        shareToken: token,
      }),
    enabled: Boolean(resolved && resolved.resourceType === 'ALBUM' && token),
    retry: false,
  });

  const resolvedResourceId = resolved?.resourceId ?? '';
  const addMediaMutation = useMutation({
    mutationFn: async (mediaIds: string[]) => {
      for (const mediaId of mediaIds) {
        await albumsApi.addAlbumMedia(resolvedResourceId, mediaId, { shareToken: token });
      }
    },
    onSuccess: () => {
      setPickerOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ['albums', 'public-share-media', resolvedResourceId, token],
      });
      toast({ title: 'Media added to album', variant: 'success' });
    },
    onError: (err) => {
      toast({ title: 'Could not add media', description: getErrorMessage(err), variant: 'error' });
    },
  });
  const updateAlbumMutation = useMutation({
    mutationFn: (values: { title: string; description: string | null }) =>
      albumsApi.updateAlbum(resolvedResourceId, values, { shareToken: token }),
    onSuccess: () => {
      setEditAlbumOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ['albums', 'public-share', resolvedResourceId, token],
      });
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      toast({ title: 'Album updated', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not update album',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const updateMediaMutation = useMutation({
    mutationFn: (originalFilename: string) =>
      mediaApi.updateMedia(
        resolvedResourceId,
        { originalFilename },
        { shareToken: token },
      ),
    onSuccess: () => {
      setEditMediaOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ['media', 'public-share', resolvedResourceId, token],
      });
      void queryClient.invalidateQueries({ queryKey: ['media'] });
      toast({ title: 'Photo details updated', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not update media',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  if (resolveQuery.isLoading) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 py-8">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="aspect-[16/10] w-full rounded-xl" />
      </div>
    );
  }

  if (resolveQuery.isError || !resolved || !token) {
    const isExpired =
      resolveQuery.error instanceof ApiError &&
      resolveQuery.error.status === 403 &&
      resolveQuery.error.code === 'SHARE_EXPIRED';

    return (
      <div className="mx-auto max-w-lg py-12">
        <EmptyState
          icon={
            isExpired ? (
              <Clock className="h-6 w-6 text-amber-600" aria-hidden="true" />
            ) : (
              <Link2Off className="h-6 w-6 text-rose-600" aria-hidden="true" />
            )
          }
          title={isExpired ? 'This share link has expired' : 'Share link not available'}
          description={
            isExpired
              ? 'Ask the owner to create a new share link if you still need access.'
              : getErrorMessage(
                  resolveQuery.error,
                  'This link may be invalid, deleted, or revoked by its owner.',
                )
          }
          action={
            <Link
              to={ROUTES.login}
              className="inline-flex h-10 items-center justify-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700"
            >
              Sign in to Gallery
            </Link>
          }
        />
      </div>
    );
  }

  const albumMediaItems = albumMediaQuery.data?.data ?? [];
  const albumTotalPages = albumMediaQuery.data?.meta.totalPages ?? 0;
  const albumTitle = albumDetailQuery.data?.title ?? 'Shared album';
  const effectivePermission = resolved.permission;
  const canEdit = effectivePermission === 'EDIT';
  const canComment = canEdit || effectivePermission === 'COMMENT';

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="neutral">{resolved.resourceType}</Badge>
            <Badge variant="brand">{resolved.permission} access</Badge>
            {resolved.resourceType === 'ALBUM' && albumDetailQuery.data?.purpose ? (
              <Badge variant="neutral">{formatAlbumPurpose(albumDetailQuery.data.purpose)}</Badge>
            ) : null}
            {resolved.expiresAt ? (
              <span className="text-xs text-slate-500">
                Expires {formatDateTime(resolved.expiresAt)}
              </span>
            ) : null}
          </div>
          <h1 className="text-xl font-semibold text-slate-900">
            {resolved.resourceType === 'MEDIA'
              ? mediaDetailQuery.data?.originalFilename ?? 'Shared photo'
              : albumTitle}
          </h1>
          {resolved.resourceType === 'ALBUM' && albumDetailQuery.data?.description ? (
            <p className="text-sm text-slate-600">{albumDetailQuery.data.description}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowQr((prev) => !prev)}>
            <QrCode className="h-4 w-4" aria-hidden="true" />
            {showQr ? 'Hide QR' : 'QR code'}
          </Button>
          {resolved.resourceType === 'MEDIA' ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setLightboxIndex(0)}>
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
                View fullscreen
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const blob = await mediaApi.fetchMediaBlob(resolved.resourceId, {
                      shareToken: token,
                      download: true,
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = mediaDetailQuery.data?.originalFilename ?? 'photo';
                    a.click();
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
              {canEdit && isAuthenticated ? (
                <Button variant="outline" size="sm" onClick={() => setEditMediaOpen(true)}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  Edit
                </Button>
              ) : null}
            </>
          ) : canEdit && isAuthenticated ? (
            <>
              <Button size="sm" onClick={() => setPickerOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add media
              </Button>
              <Button variant="outline" size="sm" onClick={() => setEditAlbumOpen(true)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit album
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {showQr && typeof window !== 'undefined' ? (
        <div className="max-w-xs">
          <ShareQrCode
            url={window.location.href}
            downloadFilename={`share-${resolved.resourceType.toLowerCase()}-qr.png`}
          />
        </div>
      ) : null}

      {canEdit && !isAuthenticated ? (
        <p className="text-sm text-slate-600">
          This share grants edit access. Sign in to edit this{' '}
          {resolved.resourceType === 'MEDIA' ? 'photo' : 'album'}.
        </p>
      ) : null}

      {resolved.resourceType === 'MEDIA' ? (
        <>
          <Card className="overflow-hidden">
            <button
              type="button"
              onClick={() => setLightboxIndex(0)}
              className="block w-full bg-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              aria-label="Open shared photo in fullscreen lightbox"
            >
              <AuthMediaImage
                mediaId={resolved.resourceId}
                alt={mediaDetailQuery.data?.originalFilename ?? 'Shared photo'}
                variant="display"
                shareToken={token}
                className="aspect-[16/10] w-full bg-slate-900"
                imgClassName="object-contain"
              />
            </button>
          </Card>

          {mediaDetailQuery.data ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Photo details</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Format</dt>
                    <dd className="font-medium text-slate-900">
                      {mediaDetailQuery.data.mimeType}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Dimensions</dt>
                    <dd className="font-medium text-slate-900">
                      {mediaDetailQuery.data.width} × {mediaDetailQuery.data.height}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Size</dt>
                    <dd className="font-medium text-slate-900">
                      {formatBytes(mediaDetailQuery.data.sizeBytes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Uploaded</dt>
                    <dd className="font-medium text-slate-900">
                      {formatDateTime(mediaDetailQuery.data.createdAt)}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          ) : null}

          <MediaLightbox
            items={[
              {
                mediaId: resolved.resourceId,
                title: mediaDetailQuery.data?.originalFilename ?? 'Shared photo',
              },
            ]}
            shareToken={token}
            currentIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
          />
        </>
      ) : albumMediaQuery.isLoading || albumDetailQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="aspect-[4/3] w-full rounded-xl" />
          ))}
        </div>
      ) : albumMediaQuery.isError ? (
        <ErrorState
          title="Unable to load shared album"
          message={getErrorMessage(
            albumMediaQuery.error,
            'This album could not be loaded with the share link.',
          )}
          onRetry={() => {
            void albumDetailQuery.refetch();
            void albumMediaQuery.refetch();
          }}
        />
      ) : albumMediaItems.length === 0 ? (
        <EmptyState
          icon={<Images className="h-6 w-6" aria-hidden="true" />}
          title="This shared album is empty"
          description="The owner has not added any photos to this album yet."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {albumMediaItems.map((item, index) => (
              <button
                key={item.mediaId}
                type="button"
                onClick={() => setLightboxIndex(index)}
                className="group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                aria-label={`Open photo ${index + 1} in lightbox`}
              >
                <AuthMediaImage
                  mediaId={item.mediaId}
                  alt={`${albumTitle} photo ${index + 1}`}
                  variant="thumbnail"
                  shareToken={token}
                  shareAlbumId={resolved.resourceId}
                  className="aspect-[4/3] w-full"
                  imgClassName="transition-transform duration-200 group-hover:scale-105"
                />
              </button>
            ))}
          </div>

          <Pagination
            page={albumPage}
            totalPages={albumTotalPages}
            onPageChange={setAlbumPage}
          />

          <MediaLightbox
            items={albumMediaItems.map((item, idx) => ({
              mediaId: item.mediaId,
              title: `${albumTitle} — Photo ${idx + 1}`,
            }))}
            shareToken={token}
            shareAlbumId={resolved.resourceId}
            currentIndex={lightboxIndex}
            onClose={() => setLightboxIndex(null)}
            onNavigate={setLightboxIndex}
          />
        </>
      )}

      <CommentSection
        targetType={resolved.resourceType}
        targetId={resolved.resourceId}
        shareToken={token}
        readOnly={!canComment}
      />

      {resolved.resourceType === 'ALBUM' ? (
        <>
          <MediaPickerDialog
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            excludeMediaIds={albumMediaItems.map((item) => item.mediaId)}
            isSubmitting={addMediaMutation.isPending}
            onConfirm={(ids) => addMediaMutation.mutateAsync(ids)}
          />
          <AlbumFormDialog
          open={editAlbumOpen}
          onClose={() => setEditAlbumOpen(false)}
          mode="edit"
          initialValues={{
            title: albumDetailQuery.data?.title ?? '',
            description: albumDetailQuery.data?.description ?? null,
            purpose: albumDetailQuery.data?.purpose,
          }}
          loading={updateAlbumMutation.isPending}
          onSubmit={(values) => updateAlbumMutation.mutate(values)}
          />
        </>
      ) : (
        <MediaEditDialog
          open={editMediaOpen}
          onClose={() => setEditMediaOpen(false)}
          initialFilename={mediaDetailQuery.data?.originalFilename ?? ''}
          loading={updateMediaMutation.isPending}
          onSubmit={(originalFilename) => updateMediaMutation.mutate(originalFilename)}
        />
      )}
    </div>
  );
}

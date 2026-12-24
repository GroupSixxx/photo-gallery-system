import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, Images, Link2Off, Maximize2 } from 'lucide-react';
import { albumsApi } from '@/features/albums';
import { AuthMediaImage, MediaLightbox, mediaApi } from '@/features/media';
import { ApiError } from '@/shared/api';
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
} from '@/shared/ui';
import { sharingApi, sharingQueryKeys } from '../api/sharingApi';

const ALBUM_MEDIA_PAGE_SIZE = 24;

export function PublicSharePage(): React.JSX.Element {
  const { token } = useParams<{ token: string }>();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [albumPage, setAlbumPage] = useState(1);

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

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="neutral">{resolved.resourceType}</Badge>
            <Badge variant="brand">{resolved.permission} access</Badge>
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

        {resolved.resourceType === 'MEDIA' ? (
          <Button variant="outline" size="sm" onClick={() => setLightboxIndex(0)}>
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
            View fullscreen
          </Button>
        ) : null}
      </div>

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
    </div>
  );
}

import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, FolderOpen, Link2Off, Maximize2 } from 'lucide-react';
import { AuthMediaImage, MediaLightbox, mediaApi } from '@/features/media';
import { ApiError } from '@/shared/api';
import { formatBytes, formatDateTime } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Skeleton,
} from '@/shared/ui';
import { sharingApi, sharingQueryKeys } from '../api/sharingApi';

export function PublicSharePage(): React.JSX.Element {
  const { token } = useParams<{ token: string }>();
  const [lightboxOpen, setLightboxOpen] = useState(false);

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

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-4">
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
              : 'Shared album'}
          </h1>
        </div>

        {resolved.resourceType === 'MEDIA' ? (
          <Button variant="outline" size="sm" onClick={() => setLightboxOpen(true)}>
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
              onClick={() => setLightboxOpen(true)}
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
            currentIndex={lightboxOpen ? 0 : null}
            onClose={() => setLightboxOpen(false)}
          />
        </>
      ) : (
        <Card>
          <CardContent className="space-y-4 py-8">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                <FolderOpen className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">Valid album share link</p>
                <p className="font-mono text-xs text-slate-500">
                  Album ID: {resolved.resourceId}
                </p>
              </div>
            </div>

            <Alert variant="info" title="Album preview requires backend support">
              This share link is valid with <strong>{resolved.permission}</strong> access, but
              anonymous public listing of album contents is not yet enabled on the Album Service
              API. Sign in if you have direct access to this album.
            </Alert>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

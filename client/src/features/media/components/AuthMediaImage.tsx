import { AlertTriangle, Clock, ImageOff, Loader2 } from 'lucide-react';
import { cn } from '@/shared/lib/cn';
import { Skeleton } from '@/shared/ui';
import type { MediaStatus, MediaVariantName } from '../api/mediaApi';
import { useMediaBlobUrl } from '../hooks/useMediaBlobUrl';

export interface AuthMediaImageProps {
  mediaId: string;
  alt: string;
  variant?: MediaVariantName;
  status?: MediaStatus;
  shareToken?: string;
  shareAlbumId?: string;
  className?: string;
  imgClassName?: string;
  allowRetry?: boolean;
}

export function AuthMediaImage({
  mediaId,
  alt,
  variant,
  status,
  shareToken,
  shareAlbumId,
  className,
  imgClassName,
  allowRetry = false,
}: AuthMediaImageProps): React.JSX.Element {
  const isWaitingForProcessing = status === 'PENDING' || status === 'PROCESSING';
  const isFailed = status === 'FAILED';
  const shouldFetch = !isWaitingForProcessing && !isFailed;

  const { objectUrl, isLoading, error, retry } = useMediaBlobUrl({
    mediaId,
    variant: status === 'READY' ? variant : variant,
    shareToken,
    shareAlbumId,
    enabled: shouldFetch,
  });

  if (isWaitingForProcessing) {
    return (
      <div
        role="status"
        aria-label={`${alt} is processing`}
        className={cn(
          'flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-100 p-4 text-center text-slate-600',
          className,
        )}
      >
        {status === 'PROCESSING' ? (
          <Loader2 className="h-6 w-6 animate-spin text-brand-600" aria-hidden="true" />
        ) : (
          <Clock className="h-6 w-6 text-slate-400" aria-hidden="true" />
        )}
        <span className="text-xs font-medium">
          {status === 'PROCESSING' ? 'Processing image…' : 'Queued for processing'}
        </span>
      </div>
    );
  }

  if (isFailed) {
    return (
      <div
        role="status"
        aria-label={`${alt} failed to process`}
        className={cn(
          'flex h-full w-full flex-col items-center justify-center gap-2 bg-red-50 p-4 text-center text-red-700',
          className,
        )}
      >
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        <span className="text-xs font-medium">Processing failed</span>
      </div>
    );
  }

  if (isLoading) {
    return <Skeleton className={cn('h-full w-full rounded-none', className)} />;
  }

  if (error || !objectUrl) {
    return (
      <div
        role="status"
        aria-label={`${alt} unavailable`}
        className={cn(
          'flex h-full w-full flex-col items-center justify-center gap-1.5 bg-slate-100 p-4 text-center text-slate-500',
          className,
        )}
      >
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span className="text-sm font-medium">Image unavailable</span>
        <span className="text-xs">This image could not be loaded.</span>
        {allowRetry ? (
          <button
            type="button"
            className="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium hover:bg-slate-200 focus-visible:ring-2 focus-visible:ring-brand-500"
            onClick={(event) => {
              event.stopPropagation();
              retry();
            }}
          >
            Retry image
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className={cn('relative overflow-hidden bg-slate-100', className)}>
      <img
        src={objectUrl}
        alt={alt}
        className={cn('h-full w-full object-cover', imgClassName)}
      />
    </div>
  );
}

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
}: AuthMediaImageProps): React.JSX.Element {
  const isWaitingForProcessing = status === 'PENDING' || status === 'PROCESSING';
  const isFailed = status === 'FAILED';
  const shouldFetch = !isWaitingForProcessing && !isFailed;

  const { objectUrl, isLoading, error } = useMediaBlobUrl({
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
        role="img"
        aria-label={`${alt} unavailable`}
        className={cn(
          'flex h-full w-full flex-col items-center justify-center gap-1.5 bg-slate-100 p-4 text-center text-slate-500',
          className,
        )}
      >
        <ImageOff className="h-5 w-5" aria-hidden="true" />
        <span className="text-xs">Image unavailable</span>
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

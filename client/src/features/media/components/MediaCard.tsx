import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { formatBytes, formatDate } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { IconButton } from '@/shared/ui';
import type { MediaItemDto } from '../api/mediaApi';
import { AuthMediaImage } from './AuthMediaImage';
import { MediaStatusBadge } from './MediaStatusBadge';

export interface MediaCardProps {
  media: MediaItemDto;
  onPreview?: (media: MediaItemDto) => void;
  onDelete?: (media: MediaItemDto) => void;
}

export function MediaCard({ media, onPreview, onDelete }: MediaCardProps): React.JSX.Element {
  return (
    <article className="group flex flex-col overflow-hidden rounded-[1.75rem] border border-gallery-border bg-white shadow-gallery transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-lg">
      <div className="relative m-2 aspect-[4/3] overflow-hidden rounded-[1.25rem] bg-brand-50">
        {onPreview ? (
          <button
            type="button"
            onClick={() => onPreview(media)}
            className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
            aria-label={`Preview ${media.originalFilename}`}
          >
            <AuthMediaImage
              mediaId={media.mediaId}
              alt={media.originalFilename}
              variant="thumbnail"
              status={media.status}
              imgClassName="transition-transform duration-200 group-hover:scale-105"
            />
          </button>
        ) : (
          <Link
            to={ROUTES.mediaDetails(media.mediaId)}
            className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
          >
            <AuthMediaImage
              mediaId={media.mediaId}
              alt={media.originalFilename}
              variant="thumbnail"
              status={media.status}
              imgClassName="transition-transform duration-200 group-hover:scale-105"
            />
          </Link>
        )}

        <div className="pointer-events-none absolute right-2 top-2">
          <MediaStatusBadge status={media.status} />
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-1.5 px-4 pb-4 pt-1">
        <div className="flex items-center gap-2">
        <Link
          to={ROUTES.mediaDetails(media.mediaId)}
          className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900 hover:text-brand-700 hover:underline"
          title={media.originalFilename}
        >
          {media.originalFilename}
        </Link>
        {onDelete ? (
          <IconButton label={`Delete ${media.originalFilename}`} variant="danger" size="sm" onClick={() => onDelete(media)}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {media.width} × {media.height} · {formatBytes(media.sizeBytes)}
          </span>
          <span className="shrink-0">{formatDate(media.createdAt)}</span>
        </div>
      </div>
    </article>
  );
}

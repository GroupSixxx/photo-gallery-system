import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { AuthMediaImage } from '@/features/media';
import { ROUTES } from '@/shared/lib/routes';
import { IconButton } from '@/shared/ui';
import type { AlbumMediaDto } from '../api/albumsApi';

export interface AlbumMediaGridProps {
  items: AlbumMediaDto[];
  canEdit: boolean;
  shareAlbumId?: string;
  reordering?: boolean;
  removingMediaId?: string | null;
  onPreview: (index: number) => void;
  onMove: (index: number, direction: 'up' | 'down') => void;
  onRemove: (mediaId: string) => void;
}

export function AlbumMediaGrid({
  items,
  canEdit,
  shareAlbumId,
  reordering = false,
  removingMediaId = null,
  onPreview,
  onMove,
  onRemove,
}: AlbumMediaGridProps): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {items.map((item, index) => {
        const isFirst = index === 0;
        const isLast = index === items.length - 1;
        const isRemoving = removingMediaId === item.mediaId;

        return (
          <article
            key={item.mediaId}
            className="flex flex-col overflow-hidden rounded-[1.75rem] border border-gallery-border bg-white shadow-gallery"
          >
            <button
              type="button"
              onClick={() => onPreview(index)}
              className="aspect-[4/3] w-full overflow-hidden bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500"
              aria-label={`Open photo ${index + 1} in lightbox`}
            >
              <AuthMediaImage
                mediaId={item.mediaId}
                alt={`Album photo ${index + 1}`}
                variant="thumbnail"
                shareAlbumId={shareAlbumId}
              />
            </button>

            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <Link
                to={
                  shareAlbumId
                    ? `${ROUTES.mediaDetails(item.mediaId)}?albumId=${encodeURIComponent(shareAlbumId)}`
                    : ROUTES.mediaDetails(item.mediaId)
                }
                className="truncate text-xs font-medium text-slate-700 hover:text-brand-700 hover:underline"
              >
                #{index + 1} · View details
              </Link>

              {canEdit ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton
                    label={`Move photo ${index + 1} earlier`}
                    size="sm"
                    disabled={isFirst || reordering}
                    onClick={() => onMove(index, 'up')}
                  >
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Move photo ${index + 1} later`}
                    size="sm"
                    disabled={isLast || reordering}
                    onClick={() => onMove(index, 'down')}
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={`Remove photo ${index + 1} from album`}
                    size="sm"
                    disabled={isRemoving || reordering}
                    onClick={() => onRemove(item.mediaId)}
                    className="text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
              ) : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}

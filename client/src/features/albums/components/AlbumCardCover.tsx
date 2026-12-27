import { useQuery } from '@tanstack/react-query';
import { FolderOpen } from 'lucide-react';
import { AuthMediaImage } from '@/features/media';
import { albumQueryKeys, albumsApi } from '../api/albumsApi';

export interface AlbumCardCoverProps {
  albumId: string;
  title: string;
}

/**
 * Displays up to 4 real Sharp-generated WebP thumbnails inside each album card.
 * Falls back gracefully to the decorative folder icon when the album is empty.
 */
export function AlbumCardCover({ albumId, title }: AlbumCardCoverProps): React.JSX.Element {
  const mediaQuery = useQuery({
    queryKey: albumQueryKeys.media(albumId, { page: 1, pageSize: 4 }),
    queryFn: () => albumsApi.listAlbumMedia(albumId, { page: 1, pageSize: 4 }),
    staleTime: 60_000,
  });

  const items = mediaQuery.data?.data ?? [];

  if (items.length === 0) {
    return (
      <div
        aria-hidden="true"
        className="album-art relative flex aspect-[16/9] items-center justify-center overflow-hidden"
      >
        <span className="flex h-16 w-16 items-center justify-center rounded-[1.5rem] bg-white/75 text-brand-700 shadow-gallery">
          <FolderOpen className="h-8 w-8" />
        </span>
      </div>
    );
  }

  if (items.length === 1) {
    return (
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-slate-100">
        <AuthMediaImage
          mediaId={items[0]!.mediaId}
          alt={`${title} cover`}
          variant="thumbnail"
          shareAlbumId={albumId}
          className="h-full w-full"
          imgClassName="transition-transform duration-300 group-hover:scale-105"
        />
      </div>
    );
  }

  const gridClass =
    items.length === 2 ? 'grid-cols-2 grid-rows-1' : 'grid-cols-2 grid-rows-2';

  return (
    <div
      className={`grid ${gridClass} aspect-[16/9] w-full gap-0.5 overflow-hidden bg-slate-200`}
    >
      {items.slice(0, 4).map((item, idx) => {
        const spanFirst = items.length === 3 && idx === 0 ? 'row-span-2' : '';
        return (
          <div key={item.mediaId} className={`relative h-full w-full overflow-hidden bg-slate-100 ${spanFirst}`}>
            <AuthMediaImage
              mediaId={item.mediaId}
              alt={`${title} preview ${idx + 1}`}
              variant="thumbnail"
              shareAlbumId={albumId}
              className="h-full w-full"
              imgClassName="transition-transform duration-300 group-hover:scale-105"
            />
          </div>
        );
      })}
    </div>
  );
}

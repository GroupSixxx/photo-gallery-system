import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Plus } from 'lucide-react';
import { formatDate } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Select,
  SkeletonCard,
  useToast,
} from '@/shared/ui';
import {
  albumQueryKeys,
  albumsApi,
  type AlbumSortBy,
  type SortOrder,
} from '../api/albumsApi';
import { AlbumFormDialog } from '../components/AlbumFormDialog';

const PAGE_SIZE = 12;

type SortOption = 'createdAt:desc' | 'createdAt:asc' | 'updatedAt:desc' | 'title:asc' | 'title:desc';

function parseSortOption(value: SortOption): { sortBy: AlbumSortBy; sortOrder: SortOrder } {
  const [sortBy, sortOrder] = value.split(':') as [AlbumSortBy, SortOrder];
  return { sortBy, sortOrder };
}

export function AlbumsListPage(): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [sortOption, setSortOption] = useState<SortOption>('createdAt:desc');
  const [createOpen, setCreateOpen] = useState(false);

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { sortBy, sortOrder } = parseSortOption(sortOption);
  const listParams = { page, pageSize: PAGE_SIZE, sortBy, sortOrder };

  const albumsQuery = useQuery({
    queryKey: albumQueryKeys.list(listParams),
    queryFn: () => albumsApi.listAlbums(listParams),
  });

  const createMutation = useMutation({
    mutationFn: (values: { title: string; description: string | null }) =>
      albumsApi.createAlbum(values),
    onSuccess: () => {
      setCreateOpen(false);
      setPage(1);
      void queryClient.invalidateQueries({ queryKey: albumQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Album created', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not create album',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const albums = albumsQuery.data?.data ?? [];
  const totalPages = albumsQuery.data?.meta.totalPages ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Albums"
        description="Group photos into curated collections."
        actions={
          <>
            <Select
              aria-label="Sort albums"
              value={sortOption}
              onChange={(event) => {
                setSortOption(event.target.value as SortOption);
                setPage(1);
              }}
              className="w-44"
            >
              <option value="createdAt:desc">Newest first</option>
              <option value="createdAt:asc">Oldest first</option>
              <option value="updatedAt:desc">Recently updated</option>
              <option value="title:asc">Title (A–Z)</option>
              <option value="title:desc">Title (Z–A)</option>
            </Select>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New album
            </Button>
          </>
        }
      />

      {albumsQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <SkeletonCard key={index} />
          ))}
        </div>
      ) : albumsQuery.isError ? (
        <ErrorState
          title="Unable to load albums"
          message={getErrorMessage(albumsQuery.error)}
          onRetry={() => void albumsQuery.refetch()}
        />
      ) : albums.length === 0 ? (
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" aria-hidden="true" />}
          title="No albums yet"
          description="Create an album to start organizing your photos."
          action={
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create album
            </Button>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {albums.map((album) => (
              <Link
                key={album.albumId}
                to={ROUTES.albumDetails(album.albumId)}
                className="group rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <Card className="h-full overflow-hidden transition-[transform,box-shadow] duration-200 group-hover:-translate-y-1 group-hover:shadow-lg">
                  <div aria-hidden="true" className="album-art relative flex aspect-[16/8] items-center justify-center overflow-hidden">
                    <span className="flex h-16 w-16 items-center justify-center rounded-[1.5rem] bg-white/75 text-brand-700 shadow-gallery">
                      <FolderOpen className="h-8 w-8" />
                    </span>
                  </div>
                  <CardHeader>
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                        <FolderOpen className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <CardTitle className="truncate group-hover:text-brand-700">
                          {album.title}
                        </CardTitle>
                        <CardDescription className="mt-1">
                          Updated {formatDate(album.updatedAt)}
                        </CardDescription>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="line-clamp-2 text-sm text-slate-600">
                      {album.description || 'No description'}
                    </p>
                  </CardContent>
                </Card>
              </Link>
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

      <AlbumFormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        mode="create"
        loading={createMutation.isPending}
        onSubmit={(values) => createMutation.mutate(values)}
      />
    </div>
  );
}

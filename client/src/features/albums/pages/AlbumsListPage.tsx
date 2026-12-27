import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderOpen, Plus } from 'lucide-react';
import { formatDate } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Badge,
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
  ALBUM_PURPOSE_OPTIONS,
  albumQueryKeys,
  albumsApi,
  formatAlbumPurpose,
  type AlbumPurpose,
  type AlbumSortBy,
  type SortOrder,
} from '../api/albumsApi';
import { AlbumCardCover } from '../components/AlbumCardCover';
import { AlbumFormDialog } from '../components/AlbumFormDialog';

const PAGE_SIZE = 12;

type SortOption = 'createdAt:desc' | 'createdAt:asc' | 'updatedAt:desc' | 'title:asc' | 'title:desc';
type PurposeFilter = 'ALL' | AlbumPurpose;

function parseSortOption(value: SortOption): { sortBy: AlbumSortBy; sortOrder: SortOrder } {
  const [sortBy, sortOrder] = value.split(':') as [AlbumSortBy, SortOrder];
  return { sortBy, sortOrder };
}

export function AlbumsListPage(): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [sortOption, setSortOption] = useState<SortOption>('createdAt:desc');
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>('ALL');
  const [createOpen, setCreateOpen] = useState(false);

  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { sortBy, sortOrder } = parseSortOption(sortOption);
  const purpose = purposeFilter === 'ALL' ? undefined : purposeFilter;
  const listParams = { page, pageSize: PAGE_SIZE, purpose, sortBy, sortOrder };

  const albumsQuery = useQuery({
    queryKey: albumQueryKeys.list(listParams),
    queryFn: () => albumsApi.listAlbums(listParams),
  });

  const createMutation = useMutation({
    mutationFn: (values: {
      title: string;
      description: string | null;
      purpose: AlbumPurpose;
    }) => albumsApi.createAlbum(values),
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
        description="Group photos by purpose into curated collections."
        actions={
          <>
            <Select
              aria-label="Filter albums by purpose"
              value={purposeFilter}
              onChange={(event) => {
                setPurposeFilter(event.target.value as PurposeFilter);
                setPage(1);
              }}
              className="w-40"
            >
              <option value="ALL">All purposes</option>
              {ALBUM_PURPOSE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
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
          title={
            purposeFilter === 'ALL'
              ? 'No albums yet'
              : `No ${formatAlbumPurpose(purposeFilter).toLowerCase()} albums`
          }
          description={
            purposeFilter === 'ALL'
              ? 'Create an album to start organizing your photos.'
              : 'Try switching purpose filters or create a new album.'
          }
          action={
            purposeFilter === 'ALL' ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create album
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setPurposeFilter('ALL')}>
                Show all albums
              </Button>
            )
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
                  <AlbumCardCover albumId={album.albumId} title={album.title} />
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <CardTitle className="truncate group-hover:text-brand-700">
                          {album.title}
                        </CardTitle>
                        <CardDescription className="mt-1">
                          Updated {formatDate(album.updatedAt)}
                        </CardDescription>
                      </div>
                      <Badge variant="brand" className="shrink-0">
                        {formatAlbumPurpose(album.purpose)}
                      </Badge>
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

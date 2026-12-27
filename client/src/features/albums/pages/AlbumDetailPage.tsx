import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Images, Pencil, Plus, Share2, Trash2 } from 'lucide-react';
import { CommentSection } from '@/features/comments';
import { MediaLightbox, MediaPickerDialog } from '@/features/media';
import { ShareResourceDialog } from '@/features/sharing';
import { useSharedCommentDisplay } from '@/features/sharing/hooks/useSharedCommentDisplay';
import { useAuth } from '@/shared/auth';
import { formatDateTime } from '@/shared/lib/format';
import { ROUTES } from '@/shared/lib/routes';
import { getErrorMessage } from '@/shared/types/api';
import {
  Badge,
  Breadcrumbs,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  Skeleton,
  useToast,
} from '@/shared/ui';
import {
  albumQueryKeys,
  albumsApi,
  formatAlbumPurpose,
  type AlbumPurpose,
} from '../api/albumsApi';
import { AlbumFormDialog } from '../components/AlbumFormDialog';
import { AlbumMediaGrid } from '../components/AlbumMediaGrid';

const MEDIA_PAGE_SIZE = 24;

export function AlbumDetailPage(): React.JSX.Element {
  const { albumId } = useParams<{ albumId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [mediaPage, setMediaPage] = useState(1);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [removeTargetId, setRemoveTargetId] = useState<string | null>(null);

  const albumQuery = useQuery({
    queryKey: albumQueryKeys.detail(albumId ?? ''),
    queryFn: () => albumsApi.getAlbum(albumId!),
    enabled: Boolean(albumId),
  });

  const mediaQuery = useQuery({
    queryKey: albumQueryKeys.media(albumId ?? '', { page: mediaPage, pageSize: MEDIA_PAGE_SIZE }),
    queryFn: () =>
      albumsApi.listAlbumMedia(albumId!, { page: mediaPage, pageSize: MEDIA_PAGE_SIZE }),
    enabled: Boolean(albumId),
  });

  const updateMutation = useMutation({
    mutationFn: (values: {
      title: string;
      description: string | null;
      purpose: AlbumPurpose;
    }) => albumsApi.updateAlbum(albumId!, values),
    onSuccess: () => {
      setEditOpen(false);
      void queryClient.invalidateQueries({ queryKey: albumQueryKeys.detail(albumId!) });
      void queryClient.invalidateQueries({ queryKey: albumQueryKeys.lists() });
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

  const deleteMutation = useMutation({
    mutationFn: () => albumsApi.deleteAlbum(albumId!),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: albumQueryKeys.detail(albumId!) });
      void queryClient.invalidateQueries({ queryKey: albumQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Album deleted', variant: 'success' });
      void navigate(ROUTES.albums);
    },
    onError: (err) => {
      toast({
        title: 'Could not delete album',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const addMediaMutation = useMutation({
    mutationFn: async (mediaIds: string[]) => {
      for (const mediaId of mediaIds) {
        await albumsApi.addAlbumMedia(albumId!, mediaId);
      }
    },
    onSuccess: () => {
      setPickerOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['albums', 'media', albumId] });
      toast({ title: 'Media added to album', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not add media',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const removeMediaMutation = useMutation({
    mutationFn: (mediaId: string) => albumsApi.removeAlbumMedia(albumId!, mediaId),
    onSuccess: () => {
      setRemoveTargetId(null);
      void queryClient.invalidateQueries({ queryKey: ['albums', 'media', albumId] });
      toast({ title: 'Removed from album', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not remove media',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedMediaIds: string[]) =>
      albumsApi.reorderAlbumMedia(albumId!, orderedMediaIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['albums', 'media', albumId] });
    },
    onError: (err) => {
      toast({
        title: 'Could not reorder photos',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const album = albumQuery.data;
  const mediaItems = mediaQuery.data?.data ?? [];
  const totalPages = mediaQuery.data?.meta.totalPages ?? 0;
  const isOwner = Boolean(album && user && album.ownerId === user.id);
  const effectivePermission =
    album?.effectivePermission ?? (isOwner ? 'EDIT' : 'VIEW');
  const canEdit = isOwner || effectivePermission === 'EDIT';
  const canComment = useSharedCommentDisplay('ALBUM', album?.albumId, album?.effectivePermission, isOwner);

  function handleMove(index: number, direction: 'up' | 'down'): void {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= mediaItems.length) return;
    const nextOrder = mediaItems.map((item) => item.mediaId);
    const [moved] = nextOrder.splice(index, 1);
    if (!moved) return;
    nextOrder.splice(targetIndex, 0, moved);
    reorderMutation.mutate(nextOrder);
  }

  if (albumQuery.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (albumQuery.isError || !album) {
    return (
      <ErrorState
        title="Unable to load album"
        message={getErrorMessage(albumQuery.error, 'This album could not be found.')}
        onRetry={() => void albumQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <Breadcrumbs
        items={[
          { label: 'Albums', to: ROUTES.albums },
          { label: album.title },
        ]}
      />

      <PageHeader
        title={album.title}
        description={
          album.description
            ? `${formatAlbumPurpose(album.purpose)} · ${album.description} · Created ${formatDateTime(album.createdAt)}`
            : `${formatAlbumPurpose(album.purpose)} · Created ${formatDateTime(album.createdAt)}`
        }
        actions={
          <>
            <Badge variant="brand" className="self-center">
              {formatAlbumPurpose(album.purpose)}
            </Badge>
            {canEdit ? (
              <Button size="sm" onClick={() => setPickerOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add media
              </Button>
            ) : null}
            {canEdit ? (
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                Edit
              </Button>
            ) : null}
            {isOwner ? (
              <>
                <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  Share
                </Button>
                <Button variant="danger" size="sm" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {mediaQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="aspect-[4/3] w-full rounded-xl" />
          ))}
        </div>
      ) : mediaQuery.isError ? (
        <ErrorState
          title="Unable to load album media"
          message={getErrorMessage(mediaQuery.error)}
          onRetry={() => void mediaQuery.refetch()}
        />
      ) : mediaItems.length === 0 ? (
        <EmptyState
          icon={<Images className="h-6 w-6" aria-hidden="true" />}
          title="This album is empty"
          description="Add photos from your gallery to populate this album."
          action={
            canEdit ? (
              <Button onClick={() => setPickerOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add media
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <AlbumMediaGrid
            items={mediaItems}
            canEdit={canEdit}
            shareAlbumId={album.albumId}
            reordering={reorderMutation.isPending}
            removingMediaId={removeMutationId(removeMediaMutation)}
            onPreview={setLightboxIndex}
            onMove={handleMove}
            onRemove={setRemoveTargetId}
          />
          <Pagination
            page={mediaPage}
            totalPages={totalPages}
            onPageChange={setMediaPage}
          />
        </>
      )}

      <CommentSection
        targetType="ALBUM"
        targetId={album.albumId}
        readOnly={!canComment}
      />

      <AlbumFormDialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        mode="edit"
        initialValues={{
          title: album.title,
          description: album.description,
          purpose: album.purpose,
        }}
        loading={updateMutation.isPending}
        onSubmit={(values) => updateMutation.mutate(values)}
      />

      <MediaPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        excludeMediaIds={mediaItems.map((item) => item.mediaId)}
        isSubmitting={addMediaMutation.isPending}
        onConfirm={(ids) => addMediaMutation.mutateAsync(ids)}
      />

      <MediaLightbox
        items={mediaItems.map((item, idx) => ({
          mediaId: item.mediaId,
          title: `${album.title} — Photo ${idx + 1}`,
        }))}
        shareAlbumId={album.albumId}
        currentIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onNavigate={setLightboxIndex}
      />

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        title="Delete album"
        description={`Are you sure you want to delete "${album.title}"? Your original photos will remain in your gallery.`}
        confirmLabel="Delete album"
        destructive
        loading={deleteMutation.isPending}
      />

      <ConfirmDialog
        open={removeTargetId !== null}
        onClose={() => setRemoveTargetId(null)}
        onConfirm={() => {
          if (removeTargetId) removeMediaMutation.mutate(removeTargetId);
        }}
        title="Remove photo from album"
        description="The photo will be detached from this album but kept in your gallery."
        confirmLabel="Remove"
        destructive
        loading={removeMediaMutation.isPending}
      />

      <ShareResourceDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        resourceType="ALBUM"
        resourceId={album.albumId}
        resourceLabel={album.title}
      />
    </div>
  );
}

function removeMutationId(mutation: { isPending: boolean; variables?: string }): string | null {
  return mutation.isPending && mutation.variables ? mutation.variables : null;
}

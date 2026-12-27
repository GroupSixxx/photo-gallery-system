import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  mediaApi,
  mediaQueryKeys,
  type MediaItemDto,
  type MediaStatus,
} from '../api/mediaApi';

const PROCESSING_POLL_INTERVAL_MS = 4_000;

function isProcessingStatus(status: MediaStatus): boolean {
  return status === 'PENDING' || status === 'PROCESSING';
}

export function useMediaList(params: {
  page: number;
  limit: number;
  status?: MediaStatus;
}) {
  return useQuery({
    queryKey: mediaQueryKeys.list(params),
    queryFn: () => mediaApi.listMedia(params),
    refetchInterval: (query) => {
      const items = query.state.data?.data ?? [];
      return items.some((item) => isProcessingStatus(item.status))
        ? PROCESSING_POLL_INTERVAL_MS
        : false;
    },
  });
}

export function useMediaDetail(
  mediaId: string | undefined,
  options: { shareToken?: string; shareAlbumId?: string; enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: mediaQueryKeys.detail(mediaId ?? '', options.shareToken, options.shareAlbumId),
    queryFn: () =>
      mediaApi.getMedia(mediaId!, {
        shareToken: options.shareToken,
        shareAlbumId: options.shareAlbumId,
      }),
    enabled: Boolean(mediaId) && (options.enabled ?? true),
    refetchInterval: (query) => {
      const item = query.state.data as MediaItemDto | undefined;
      return item && isProcessingStatus(item.status)
        ? PROCESSING_POLL_INTERVAL_MS
        : false;
    },
  });
}

export function useDeleteMedia() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (mediaId: string) => mediaApi.deleteMedia(mediaId),
    onSuccess: (_result, mediaId) => {
      queryClient.removeQueries({ queryKey: ['media', 'detail', mediaId] });
      void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
    },
  });
}

export function useUpdateMedia() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      mediaId: string;
      originalFilename: string;
      shareToken?: string;
      shareAlbumId?: string;
    }) =>
      mediaApi.updateMedia(
        input.mediaId,
        { originalFilename: input.originalFilename },
        { shareToken: input.shareToken, shareAlbumId: input.shareAlbumId },
      ),
    onSuccess: (_result, input) => {
      void queryClient.invalidateQueries({
        queryKey: mediaQueryKeys.detail(input.mediaId),
      });
      void queryClient.invalidateQueries({ queryKey: mediaQueryKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: ['albums'] });
    },
  });
}

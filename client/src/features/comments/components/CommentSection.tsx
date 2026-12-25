import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { getErrorMessage } from '@/shared/types/api';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Pagination,
  Skeleton,
  Textarea,
  useToast,
} from '@/shared/ui';
import {
  commentQueryKeys,
  commentsApi,
  type CommentTargetType,
} from '../api/commentsApi';
import {
  commentFormSchema,
  type CommentFormValues,
} from '../schemas/commentSchema';
import { CommentItem } from './CommentItem';

export interface CommentSectionProps {
  targetType: CommentTargetType;
  targetId: string;
  readOnly?: boolean;
  title?: string;
  shareToken?: string;
  shareAlbumId?: string;
}

const PAGE_SIZE = 10;

export function CommentSection({
  targetType,
  targetId,
  readOnly = false,
  title = 'Comments',
  shareToken,
  shareAlbumId,
}: CommentSectionProps): React.JSX.Element {
  const { isAuthenticated } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);

  const form = useForm<CommentFormValues>({
    resolver: zodResolver(commentFormSchema),
    defaultValues: { content: '' },
  });

  const listParams = {
    targetType,
    targetId,
    topLevelOnly: true,
    page,
    pageSize: PAGE_SIZE,
    sortBy: 'createdAt' as const,
    sortOrder: 'desc' as const,
    ...(shareToken ? { shareToken } : {}),
    ...(shareAlbumId ? { shareAlbumId } : {}),
  };

  const commentsQuery = useQuery({
    queryKey: commentQueryKeys.list(listParams),
    queryFn: () => commentsApi.list(listParams),
    enabled: Boolean(targetId) && isAuthenticated,
  });

  const createMutation = useMutation({
    mutationFn: (content: string) =>
      commentsApi.create({ targetType, targetId, content, shareToken, shareAlbumId }),
    onSuccess: () => {
      form.reset({ content: '' });
      setPage(1);
      void queryClient.invalidateQueries({
        queryKey: commentQueryKeys.all,
      });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Comment posted', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not post comment',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const comments = commentsQuery.data?.data ?? [];
  const total = commentsQuery.data?.meta.total ?? 0;
  const totalPages = commentsQuery.data?.meta.totalPages ?? 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageSquare className="h-4 w-4 text-slate-500" aria-hidden="true" />
          <span>{title}</span>
          {total > 0 ? (
            <span className="text-sm font-normal text-slate-500">({total})</span>
          ) : null}
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-6">
        {!readOnly && isAuthenticated ? (
          <form
            onSubmit={form.handleSubmit((values) =>
              createMutation.mutate(values.content),
            )}
            className="space-y-3"
          >
            <Textarea
              rows={3}
              placeholder="Write a comment…"
              aria-label="Add a comment"
              invalid={Boolean(form.formState.errors.content)}
              {...form.register('content')}
            />
            {form.formState.errors.content ? (
              <p className="text-xs text-red-600" role="alert">
                {form.formState.errors.content.message}
              </p>
            ) : null}
            <div className="flex justify-end">
              <Button type="submit" size="sm" loading={createMutation.isPending}>
                Post comment
              </Button>
            </div>
          </form>
        ) : null}

        {!isAuthenticated ? (
          <p className="text-sm text-slate-500">
            Sign in to view and post comments.
          </p>
        ) : commentsQuery.isLoading ? (
          <div className="space-y-4">
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="flex gap-3">
                <Skeleton className="h-8 w-8 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-36" />
                  <Skeleton className="h-4 w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : commentsQuery.isError ? (
          <ErrorState
            title="Unable to load comments"
            message={getErrorMessage(commentsQuery.error)}
            onRetry={() => void commentsQuery.refetch()}
          />
        ) : comments.length === 0 ? (
          <EmptyState
            icon={<MessageSquare className="h-5 w-5" aria-hidden="true" />}
            title="No comments yet"
            description={
              readOnly
                ? 'There are no comments on this item.'
                : 'Start the conversation by leaving the first comment.'
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-slate-100">
              {comments.map((comment) => (
                <CommentItem
                  key={comment.commentId}
                  comment={comment}
                  targetType={targetType}
                  targetId={targetId}
                  readOnly={readOnly}
                  shareToken={shareToken}
                  shareAlbumId={shareAlbumId}
                />
              ))}
            </ul>
            <Pagination
              page={page}
              totalPages={totalPages}
              onPageChange={setPage}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

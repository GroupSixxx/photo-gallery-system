import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquareReply, Pencil, Trash2 } from 'lucide-react';
import { useAuth } from '@/shared/auth';
import { formatDateTime } from '@/shared/lib/format';
import { getErrorMessage } from '@/shared/types/api';
import {
  Avatar,
  Button,
  ConfirmDialog,
  Textarea,
  useToast,
} from '@/shared/ui';
import {
  commentQueryKeys,
  commentsApi,
  type CommentDto,
  type CommentTargetType,
} from '../api/commentsApi';
import {
  commentFormSchema,
  type CommentFormValues,
} from '../schemas/commentSchema';

export interface CommentItemProps {
  comment: CommentDto;
  targetType: CommentTargetType;
  targetId: string;
  readOnly?: boolean;
  isReply?: boolean;
  shareToken?: string;
  shareAlbumId?: string;
}

function useAuthorDisplayName(authorId: string): string {
  const { isAuthenticated, user } = useAuth();
  const isCurrentUser = user?.id === authorId;

  const profileQuery = useQuery({
    queryKey: commentQueryKeys.author(authorId),
    queryFn: () => commentsApi.getAuthorProfile(authorId),
    enabled: isAuthenticated && Boolean(authorId),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (profileQuery.data?.displayName?.trim()) {
    return profileQuery.data.displayName.trim();
  }
  if (isCurrentUser) {
    return user.email;
  }
  return 'Gallery member';
}

export function CommentItem({
  comment,
  targetType,
  targetId,
  readOnly = false,
  isReply = false,
  shareToken,
  shareAlbumId,
}: CommentItemProps): React.JSX.Element {
  const { user, isAuthenticated } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [isEditing, setIsEditing] = useState(false);
  const [isReplying, setIsReplying] = useState(false);
  const [showReplies, setShowReplies] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const authorName = useAuthorDisplayName(comment.authorId);
  const isAuthor = Boolean(user && user.id === comment.authorId);
  const wasEdited = comment.updatedAt !== comment.createdAt;

  const editForm = useForm<CommentFormValues>({
    resolver: zodResolver(commentFormSchema),
    defaultValues: { content: comment.content },
  });

  const replyForm = useForm<CommentFormValues>({
    resolver: zodResolver(commentFormSchema),
    defaultValues: { content: '' },
  });

  const repliesQuery = useQuery({
    queryKey: commentQueryKeys.list({
      targetType,
      targetId,
      parentId: comment.commentId,
      page: 1,
      pageSize: 50,
      sortBy: 'createdAt',
      sortOrder: 'asc',
      ...(shareToken ? { shareToken } : {}),
      ...(shareAlbumId ? { shareAlbumId } : {}),
    }),
    queryFn: () =>
      commentsApi.list({
        targetType,
        targetId,
        parentId: comment.commentId,
        page: 1,
        pageSize: 50,
        sortBy: 'createdAt',
        sortOrder: 'asc',
        shareToken,
        shareAlbumId,
      }),
    enabled: !isReply && showReplies && isAuthenticated,
  });

  const updateMutation = useMutation({
    mutationFn: (content: string) =>
      commentsApi.update(comment.commentId, content, shareToken, shareAlbumId),
    onSuccess: () => {
      setIsEditing(false);
      void queryClient.invalidateQueries({ queryKey: commentQueryKeys.all });
      toast({ title: 'Comment updated', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not update comment',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => commentsApi.remove(comment.commentId, shareToken, shareAlbumId),
    onSuccess: () => {
      setDeleteOpen(false);
      void queryClient.invalidateQueries({ queryKey: commentQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Comment deleted', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not delete comment',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  const replyMutation = useMutation({
    mutationFn: (content: string) =>
      commentsApi.create({
        targetType,
        targetId,
        content,
        parentId: comment.commentId,
        shareToken,
        shareAlbumId,
      }),
    onSuccess: () => {
      replyForm.reset({ content: '' });
      setIsReplying(false);
      setShowReplies(true);
      void queryClient.invalidateQueries({ queryKey: commentQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      toast({ title: 'Reply posted', variant: 'success' });
    },
    onError: (err) => {
      toast({
        title: 'Could not post reply',
        description: getErrorMessage(err),
        variant: 'error',
      });
    },
  });

  function handleStartEdit(): void {
    editForm.reset({ content: comment.content });
    setIsEditing(true);
  }

  const replies = repliesQuery.data?.data ?? [];

  return (
    <li className="space-y-3 py-4 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <Avatar name={authorName} size="sm" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-semibold text-slate-900">{authorName}</span>
            <span className="text-slate-400" aria-hidden="true">
              ·
            </span>
            <time dateTime={comment.createdAt} className="text-slate-500">
              {formatDateTime(comment.createdAt)}
            </time>
            {wasEdited ? <span className="italic text-slate-400">(edited)</span> : null}
          </div>

          {isEditing ? (
            <form
              onSubmit={editForm.handleSubmit((values) =>
                updateMutation.mutate(values.content),
              )}
              className="space-y-2 pt-1"
            >
              <Textarea
                rows={3}
                aria-label="Edit comment"
                invalid={Boolean(editForm.formState.errors.content)}
                {...editForm.register('content')}
              />
              {editForm.formState.errors.content ? (
                <p className="text-xs text-red-600" role="alert">
                  {editForm.formState.errors.content.message}
                </p>
              ) : null}
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" loading={updateMutation.isPending}>
                  Save
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditing(false)}
                  disabled={updateMutation.isPending}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <p className="whitespace-pre-wrap text-sm text-slate-700">{comment.content}</p>
          )}

          {!isEditing ? (
            <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
              {!isReply && !readOnly && isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => setIsReplying((prev) => !prev)}
                  className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-brand-700"
                >
                  <MessageSquareReply className="h-3.5 w-3.5" aria-hidden="true" />
                  Reply
                </button>
              ) : null}

              {!isReply && isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => setShowReplies((prev) => !prev)}
                  className="font-medium text-slate-500 hover:text-slate-800"
                >
                  {showReplies ? 'Hide replies' : 'View replies'}
                </button>
              ) : null}

              {isAuthor && !readOnly ? (
                <>
                  <button
                    type="button"
                    onClick={handleStartEdit}
                    className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-brand-700"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteOpen(true)}
                    className="inline-flex items-center gap-1 font-medium text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {isReplying ? (
        <form
          onSubmit={replyForm.handleSubmit((values) =>
            replyMutation.mutate(values.content),
          )}
          className="ml-11 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          <Textarea
            rows={2}
            placeholder="Write a reply…"
            aria-label="Write a reply"
            invalid={Boolean(replyForm.formState.errors.content)}
            {...replyForm.register('content')}
          />
          {replyForm.formState.errors.content ? (
            <p className="text-xs text-red-600" role="alert">
              {replyForm.formState.errors.content.message}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" loading={replyMutation.isPending}>
              Post reply
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setIsReplying(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {!isReply && showReplies ? (
        <div className="ml-11 border-l-2 border-slate-100 pl-4">
          {repliesQuery.isLoading ? (
            <p className="py-2 text-xs text-slate-500">Loading replies…</p>
          ) : repliesQuery.isError ? (
            <p className="py-2 text-xs text-red-600">
              {getErrorMessage(repliesQuery.error, 'Could not load replies.')}
            </p>
          ) : replies.length === 0 ? (
            <p className="py-2 text-xs text-slate-400">No replies yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {replies.map((reply) => (
                <CommentItem
                  key={reply.commentId}
                  comment={reply}
                  targetType={targetType}
                  targetId={targetId}
                  readOnly={readOnly}
                  isReply
                  shareToken={shareToken}
                  shareAlbumId={shareAlbumId}
                />
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
        title="Delete comment"
        description="Are you sure you want to delete this comment? This cannot be undone."
        confirmLabel="Delete"
        destructive
        loading={deleteMutation.isPending}
      />
    </li>
  );
}

import { z } from 'zod';

/**
 * Strict request validators for Comment Service endpoints.
 * Unknown body/params/query fields are rejected with 400 VALIDATION_ERROR.
 */

export const commentTargetTypeSchema = z.enum(['ALBUM', 'MEDIA']);
export const commentSortBySchema = z.enum(['createdAt', 'updatedAt']);
export const sortOrderSchema = z.enum(['asc', 'desc']);

const contentSchema = z
  .string()
  .trim()
  .min(1, 'Comment content is required.')
  .max(2000, 'Comment content must be at most 2000 characters.');

const canonicalUuidSchema = (message: string) =>
  z.uuid(message).transform((value) => value.toLowerCase());

export const commentIdParamsSchema = z
  .object({
    commentId: canonicalUuidSchema('commentId must be a valid UUID.'),
  })
  .strict();

export const createCommentBodySchema = z
  .object({
    targetType: commentTargetTypeSchema,
    targetId: canonicalUuidSchema('targetId must be a valid UUID.'),
    content: contentSchema,
    parentId: canonicalUuidSchema('parentId must be a valid UUID.').nullable().optional(),
  })
  .strict();

export const updateCommentBodySchema = z
  .object({
    content: contentSchema,
  })
  .strict();

export const listCommentsQuerySchema = z
  .object({
    targetType: commentTargetTypeSchema,
    targetId: canonicalUuidSchema('targetId must be a valid UUID.'),
    parentId: canonicalUuidSchema('parentId must be a valid UUID.').optional(),
    topLevelOnly: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: commentSortBySchema.default('createdAt'),
    sortOrder: sortOrderSchema.default('desc'),
  })
  .strict()
  .superRefine((query, ctx) => {
    if (query.topLevelOnly && query.parentId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['parentId'],
        message: 'parentId cannot be combined with topLevelOnly=true.',
      });
    }
  });

export type CommentIdParams = z.infer<typeof commentIdParamsSchema>;
export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;
export type UpdateCommentBody = z.infer<typeof updateCommentBodySchema>;
export type ListCommentsQuery = z.infer<typeof listCommentsQuerySchema>;

import { z } from 'zod';

/**
 * Strict request validators for Sharing Service endpoints.
 * Unknown fields and client-supplied owner/user identity fields are rejected
 * with 400 VALIDATION_ERROR. UUIDs are canonicalized to lowercase.
 */

export const shareResourceTypeSchema = z.enum(['ALBUM', 'MEDIA']);
export const sharePermissionSchema = z.enum(['VIEW', 'COMMENT', 'EDIT']);
export const shareStatusFilterSchema = z.enum(['active', 'expired', 'revoked', 'all']);
export const shareSortBySchema = z.enum(['createdAt', 'updatedAt']);
export const sortOrderSchema = z.enum(['asc', 'desc']);

const canonicalUuidSchema = (message: string) =>
  z.uuid(message).transform((value) => value.toLowerCase());

const shareTokenInputSchema = z
  .string()
  .trim()
  .min(16, 'shareToken is invalid.')
  .max(512, 'shareToken is invalid.');

const recipientEmailSchema = z
  .string()
  .trim()
  .min(1, 'recipientEmail is required when isPublic is false.')
  .max(254, 'recipientEmail must be at most 254 characters.')
  .pipe(z.email('recipientEmail must be a valid email address.'))
  .transform((value) => value.toLowerCase());

export const shareIdParamsSchema = z
  .object({
    shareId: canonicalUuidSchema('shareId must be a valid UUID.'),
  })
  .strict();

export const createShareBodySchema = z
  .object({
    resourceType: shareResourceTypeSchema,
    resourceId: canonicalUuidSchema('resourceId must be a valid UUID.'),
    permission: sharePermissionSchema,
    isPublic: z.boolean().default(false),
    recipientUserId: canonicalUuidSchema('recipientUserId must be a valid UUID.')
      .nullable()
      .optional(),
    recipientEmail: recipientEmailSchema.nullable().optional(),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    const hasRecipientUserId =
      body.recipientUserId !== undefined && body.recipientUserId !== null;
    const hasRecipientEmail = body.recipientEmail !== undefined && body.recipientEmail !== null;

    if (body.isPublic) {
      if (hasRecipientUserId) {
        ctx.addIssue({
          code: 'custom',
          path: ['recipientUserId'],
          message: 'Public shares cannot specify recipientUserId.',
        });
      }
      if (hasRecipientEmail) {
        ctx.addIssue({
          code: 'custom',
          path: ['recipientEmail'],
          message: 'Public shares cannot specify recipientEmail.',
        });
      }
      return;
    }

    if (hasRecipientUserId && hasRecipientEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['recipientEmail'],
        message: 'Specify either recipientEmail or recipientUserId, not both.',
      });
      return;
    }
    if (!hasRecipientUserId && !hasRecipientEmail) {
      ctx.addIssue({
        code: 'custom',
        path: ['recipientEmail'],
        message: 'recipientEmail is required when isPublic is false.',
      });
    }
  });

export const updateShareBodySchema = z
  .object({
    permission: sharePermissionSchema.optional(),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine(
    (body) => body.permission !== undefined || body.expiresAt !== undefined,
    'At least one of permission or expiresAt must be provided.',
  );

export const listSharesQuerySchema = z
  .object({
    resourceType: shareResourceTypeSchema.optional(),
    resourceId: canonicalUuidSchema('resourceId must be a valid UUID.').optional(),
    status: shareStatusFilterSchema.default('active'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sortBy: shareSortBySchema.default('createdAt'),
    sortOrder: sortOrderSchema.default('desc'),
  })
  .strict()
  .superRefine((query, ctx) => {
    if (query.resourceId !== undefined && query.resourceType === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resourceType'],
        message: 'resourceType is required when filtering by resourceId.',
      });
    }
  });

export const resolvePublicShareBodySchema = z
  .object({
    shareToken: shareTokenInputSchema,
    resourceType: shareResourceTypeSchema.optional(),
    resourceId: canonicalUuidSchema('resourceId must be a valid UUID.').optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.resourceId !== undefined && body.resourceType === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resourceType'],
        message: 'resourceType is required when resourceId is provided.',
      });
    }
  });

export const accessCheckBodySchema = z
  .object({
    resourceType: shareResourceTypeSchema,
    resourceId: canonicalUuidSchema('resourceId must be a valid UUID.'),
    requiredPermission: sharePermissionSchema.default('VIEW'),
    shareToken: shareTokenInputSchema.optional(),
  })
  .strict();

export type ShareIdParams = z.infer<typeof shareIdParamsSchema>;
export type CreateShareBody = z.infer<typeof createShareBodySchema>;
export type UpdateShareBody = z.infer<typeof updateShareBodySchema>;
export type ListSharesQuery = z.infer<typeof listSharesQuerySchema>;
export type ResolvePublicShareBody = z.infer<typeof resolvePublicShareBodySchema>;
export type AccessCheckBody = z.infer<typeof accessCheckBodySchema>;

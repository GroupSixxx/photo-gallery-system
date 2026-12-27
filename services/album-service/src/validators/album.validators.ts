import { z } from 'zod';
import { isUuid } from '../utils/uuid';

/**
 * Strict request validation for Album Service REST endpoints.
 *
 * Unknown body/query/param keys are rejected so clients cannot smuggle
 * server-owned fields such as `ownerId`, `deletedAt`, membership positions,
 * or timestamps. All path IDs are validated as UUIDs before reaching the
 * database or outbound Media Service call.
 */

const uuidSchema = (field: string) =>
  z.string().refine(isUuid, `${field} must be a valid UUID`);

const albumTitleSchema = z
  .string()
  .trim()
  .min(1, 'Title is required')
  .max(120, 'Title must be at most 120 characters');

const albumDescriptionSchema = z
  .string()
  .trim()
  .max(2000, 'Description must be at most 2000 characters')
  .nullable();

export const albumPurposeSchema = z.enum([
  'EXHIBITION',
  'WEDDING',
  'FRIENDS',
  'INDIVIDUAL',
  'GROUP',
  'OTHER',
]);

export type AlbumPurposeValue = z.infer<typeof albumPurposeSchema>;

export const createAlbumBodySchema = z
  .object({
    title: albumTitleSchema,
    description: albumDescriptionSchema.optional(),
    purpose: albumPurposeSchema.default('OTHER'),
  })
  .strict();

export type CreateAlbumBody = z.infer<typeof createAlbumBodySchema>;

export const updateAlbumBodySchema = z
  .object({
    title: albumTitleSchema.optional(),
    description: albumDescriptionSchema.optional(),
    purpose: albumPurposeSchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.purpose !== undefined,
    {
      message: 'At least one of title, description, or purpose is required',
    },
  );

export type UpdateAlbumBody = z.infer<typeof updateAlbumBodySchema>;

export const albumIdParamsSchema = z
  .object({
    albumId: uuidSchema('albumId'),
  })
  .strict();

export type AlbumIdParams = z.infer<typeof albumIdParamsSchema>;

export const albumMediaParamsSchema = z
  .object({
    albumId: uuidSchema('albumId'),
    mediaId: uuidSchema('mediaId'),
  })
  .strict();

export type AlbumMediaParams = z.infer<typeof albumMediaParamsSchema>;

const pageSchema = z.coerce
  .number({ message: 'page must be an integer' })
  .int('page must be an integer')
  .min(1, 'page must be at least 1')
  .default(1);

const pageSizeSchema = z.coerce
  .number({ message: 'pageSize must be an integer' })
  .int('pageSize must be an integer')
  .min(1, 'pageSize must be at least 1')
  .max(100, 'Page size must be at most 100')
  .default(20);

export const listAlbumsQuerySchema = z
  .object({
    page: pageSchema,
    pageSize: pageSizeSchema,
    purpose: albumPurposeSchema.optional(),
    sortBy: z.enum(['createdAt', 'updatedAt', 'title']).default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export type ListAlbumsQuery = z.infer<typeof listAlbumsQuerySchema>;

export const listAlbumMediaQuerySchema = z
  .object({
    page: pageSchema,
    pageSize: pageSizeSchema,
  })
  .strict();

export type ListAlbumMediaQuery = z.infer<typeof listAlbumMediaQuerySchema>;

export const addAlbumMediaBodySchema = z
  .object({
    mediaId: uuidSchema('mediaId'),
  })
  .strict();

export type AddAlbumMediaBody = z.infer<typeof addAlbumMediaBodySchema>;

export const reorderAlbumMediaBodySchema = z
  .object({
    orderedMediaIds: z
      .array(uuidSchema('orderedMediaIds item'), {
        message: 'orderedMediaIds must be an array of UUIDs',
      })
      .max(10_000, 'orderedMediaIds is too long')
      .refine(
        (ids) => new Set(ids).size === ids.length,
        'orderedMediaIds must not contain duplicate media IDs',
      ),
  })
  .strict();

export type ReorderAlbumMediaBody = z.infer<typeof reorderAlbumMediaBodySchema>;

import { z } from 'zod';
import { ALLOWED_VARIANTS } from '../utils/object-keys';

export const mediaIdParamsSchema = z.object({
  mediaId: z.uuid('mediaId must be a valid UUID.'),
});

export const uploadBodySchema = z
  .object({
    originAlbumId: z.uuid('originAlbumId must be a valid UUID.').optional(),
  })
  .strict();

export const listMediaQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']).optional(),
});

export const contentQuerySchema = z.object({
  variant: z.enum(ALLOWED_VARIANTS).optional(),
  download: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  track: z.enum(['view']).optional(),
});

export const updateMediaBodySchema = z
  .object({
    originalFilename: z
      .string()
      .trim()
      .min(1, 'originalFilename is required.')
      .max(200, 'originalFilename must be at most 200 characters.'),
  })
  .strict();

const variantResultSchema = z
  .object({
    variant: z.enum(ALLOWED_VARIANTS),
    objectKey: z.string().min(1).max(512),
    mimeType: z.enum(['image/webp', 'image/jpeg', 'image/png']),
    width: z.number().int().min(1).max(50000),
    height: z.number().int().min(1).max(50000),
    sizeBytes: z.number().int().min(1),
  })
  .strict();

export const processingResultSchema = z.discriminatedUnion('status', [
  z
    .object({
      processingRequestId: z.uuid(),
      status: z.literal('COMPLETED'),
      variants: z.array(variantResultSchema).min(1).max(10),
      completedAt: z.iso.datetime({ offset: true }).optional(),
    })
    .strict(),
  z
    .object({
      processingRequestId: z.uuid(),
      status: z.literal('FAILED'),
      errorCode: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[A-Z0-9_]+$/),
      retryable: z.boolean().default(false),
      failedAt: z.iso.datetime({ offset: true }).optional(),
    })
    .strict(),
]);

export type ProcessingResultInput = z.infer<typeof processingResultSchema>;

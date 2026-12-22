import { z } from 'zod';

export const ALLOWED_VARIANTS = ['thumbnail', 'display'] as const;
export type RequestedVariant = (typeof ALLOWED_VARIANTS)[number];

export const mediaProcessingRequestedSchema = z
  .object({
    eventId: z.uuid(),
    eventType: z.literal('media.processing_requested'),
    occurredAt: z.iso.datetime({ offset: true }),
    service: z.literal('media-service'),
    version: z.literal(1),
    correlationId: z.string().min(1).max(128).optional(),
    data: z.object({
      mediaId: z.uuid(),
      ownerId: z.uuid(),
      originalObjectKey: z.string().min(1).max(512),
      requestedVariants: z.array(z.enum(ALLOWED_VARIANTS)).min(1).max(5),
      requestedAt: z.iso.datetime({ offset: true }),
    }),
  })
  .strict();

export type MediaProcessingRequestedEvent = z.infer<typeof mediaProcessingRequestedSchema>;

export function isValidOriginalObjectKey(key: string, ownerId: string, mediaId: string): boolean {
  const expectedPrefix = `originals/${ownerId}/${mediaId}/`;
  if (!key.startsWith(expectedPrefix)) {
    return false;
  }
  if (key.includes('..') || key.includes('\\')) {
    return false;
  }
  return /^originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/original\.(jpg|png|webp)$/i.test(key);
}

export function buildVariantObjectKey(
  ownerId: string,
  mediaId: string,
  variant: RequestedVariant,
): string {
  return `variants/${ownerId}/${mediaId}/${variant}.webp`;
}

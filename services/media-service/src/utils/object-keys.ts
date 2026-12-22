export const ALLOWED_IMAGE_MIMES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

export type AllowedImageMime = keyof typeof ALLOWED_IMAGE_MIMES;
export type AllowedImageExtension = (typeof ALLOWED_IMAGE_MIMES)[AllowedImageMime];

export const ALLOWED_VARIANTS = ['thumbnail', 'display'] as const;
export type MediaVariantName = (typeof ALLOWED_VARIANTS)[number];

export function buildOriginalObjectKey(
  ownerId: string,
  mediaId: string,
  extension: AllowedImageExtension,
): string {
  return `originals/${ownerId}/${mediaId}/original.${extension}`;
}

export function buildVariantObjectKey(
  ownerId: string,
  mediaId: string,
  variant: MediaVariantName,
  extension = 'webp',
): string {
  return `variants/${ownerId}/${mediaId}/${variant}.${extension}`;
}

/**
 * Normalize an untrusted uploaded filename for metadata/Content-Disposition ONLY.
 * Never concatenate the result into filesystem paths or MinIO object keys.
 */
export function sanitizeDisplayFilename(raw: string): string {
  const base = raw
    .replaceAll('\\', '/')
    .split('/')
    .pop() ?? 'image';

  // Strip control characters, quotes, and path-like characters.
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"<>:|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') {
    return 'image';
  }

  return cleaned.slice(0, 200);
}

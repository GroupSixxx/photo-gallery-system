import sharp from 'sharp';
import type { RequestedVariant } from '../events/media-processing.schema';
import { ProcessingError } from '../utils/errors';

const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp']);

export interface ImageProcessorOptions {
  maxBytes: number;
  maxPixels: number;
  thumbnailMaxEdge: number;
  thumbnailQuality: number;
  displayMaxEdge: number;
  displayQuality: number;
}

export interface GeneratedVariant {
  variant: RequestedVariant;
  buffer: Buffer;
  mimeType: 'image/webp';
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Validate input bytes and generate optimized, metadata-stripped WebP variants.
 *
 * Security controls:
 * - `limitInputPixels` prevents decompression-bomb memory exhaustion.
 * - Strict allowlist of decoded Sharp formats (`jpeg`, `png`, `webp`).
 * - `.rotate()` auto-orients pixels from EXIF before metadata/GPS is stripped
 *   (Sharp drops EXIF/GPS/XMP automatically when `.withMetadata()` is NOT called).
 */
export async function generateVariants(
  inputBuffer: Buffer,
  requestedVariants: RequestedVariant[],
  options: ImageProcessorOptions,
): Promise<GeneratedVariant[]> {
  if (inputBuffer.length === 0) {
    throw new ProcessingError('IMAGE_CORRUPT', 'Image buffer is empty.', false);
  }
  if (inputBuffer.length > options.maxBytes) {
    throw new ProcessingError(
      'IMAGE_TOO_LARGE',
      `Image exceeds maximum allowed byte size (${options.maxBytes}).`,
      false,
    );
  }

  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(inputBuffer, {
      limitInputPixels: options.maxPixels,
      failOn: 'error',
    }).metadata();
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Invalid image data';
    if (/pixel limit/i.test(msg)) {
      throw new ProcessingError('IMAGE_TOO_LARGE', 'Image exceeds maximum pixel limit.', false);
    }
    throw new ProcessingError('IMAGE_CORRUPT', 'Unable to decode image metadata.', false);
  }

  if (!metadata.format || !ALLOWED_SHARP_FORMATS.has(metadata.format)) {
    throw new ProcessingError(
      'UNSUPPORTED_FORMAT',
      `Unsupported image format: ${metadata.format ?? 'unknown'}.`,
      false,
    );
  }

  const uniqueVariants = [...new Set(requestedVariants)];
  const results: GeneratedVariant[] = [];

  for (const variant of uniqueVariants) {
    const maxEdge = variant === 'thumbnail' ? options.thumbnailMaxEdge : options.displayMaxEdge;
    const quality = variant === 'thumbnail' ? options.thumbnailQuality : options.displayQuality;

    try {
      const { data, info } = await sharp(inputBuffer, {
        limitInputPixels: options.maxPixels,
        failOn: 'error',
      })
        .rotate()
        .resize({
          width: maxEdge,
          height: maxEdge,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality, effort: 4 })
        .toBuffer({ resolveWithObject: true });

      results.push({
        variant,
        buffer: data,
        mimeType: 'image/webp',
        width: info.width,
        height: info.height,
        sizeBytes: info.size,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Image transform failed';
      if (/pixel limit/i.test(msg)) {
        throw new ProcessingError('IMAGE_TOO_LARGE', 'Image exceeds maximum pixel limit.', false);
      }
      throw new ProcessingError('IMAGE_CORRUPT', 'Image failed Sharp transformation.', false);
    }
  }

  return results;
}

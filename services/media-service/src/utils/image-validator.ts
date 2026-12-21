import { Errors } from './errors';
import {
  ALLOWED_IMAGE_MIMES,
  type AllowedImageExtension,
  type AllowedImageMime,
} from './object-keys';

export interface ValidatedImageInfo {
  mimeType: AllowedImageMime;
  extension: AllowedImageExtension;
  width: number;
  height: number;
}

export interface ImageValidationLimits {
  maxBytes: number;
  maxWidth: number;
  maxHeight: number;
  maxPixels: number;
}

/** Detect image MIME from magic bytes only (never trust extension or client header). */
export function detectMimeFromMagicBytes(buffer: Buffer): AllowedImageMime | null {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" <4-byte size> "WEBP"
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

function parsePngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) {
    return null;
  }
  if (buffer.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return null;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width === 0 || height === 0) {
    return null;
  }
  return { width, height };
}

function parseWebpDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 20) {
    return null;
  }
  const chunkType = buffer.subarray(12, 16).toString('ascii');

  if (chunkType === 'VP8X') {
    if (buffer.length < 30) {
      return null;
    }
    const width = 1 + buffer.readUIntLE(24, 3);
    const height = 1 + buffer.readUIntLE(27, 3);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (chunkType === 'VP8L') {
    if (buffer.length < 25 || buffer[20] !== 0x2f) {
      return null;
    }
    const b1 = buffer[21] ?? 0;
    const b2 = buffer[22] ?? 0;
    const b3 = buffer[23] ?? 0;
    const b4 = buffer[24] ?? 0;
    const width = 1 + (((b2 & 0x3f) << 8) | b1);
    const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (chunkType === 'VP8 ') {
    if (buffer.length < 30) {
      return null;
    }
    // VP8 keyframe start code: 9D 01 2A at offset 23..25
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) {
      return null;
    }
    const width = buffer.readUInt16LE(26) & 0x3fff;
    const height = buffer.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  return null;
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function parseJpegDimensions(buffer: Buffer): { width: number; height: number } | null {
  let offset = 2; // Skip SOI FF D8
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      return null;
    }
    // Skip fill bytes (0xFF)
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.length) {
      return null;
    }
    const marker = buffer[offset] ?? 0;
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    // Stop at Start of Scan (compressed image data follows)
    if (marker === 0xda) {
      return null;
    }
    if (offset + 2 > buffer.length) {
      return null;
    }
    const segmentLength = buffer.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buffer.length) {
      return null;
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7 || offset + 7 > buffer.length) {
        return null;
      }
      const height = buffer.readUInt16BE(offset + 3);
      const width = buffer.readUInt16BE(offset + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }

    offset += segmentLength;
  }
  return null;
}

function parseImageDimensions(
  buffer: Buffer,
  mimeType: AllowedImageMime,
): { width: number; height: number } | null {
  switch (mimeType) {
    case 'image/png':
      return parsePngDimensions(buffer);
    case 'image/webp':
      return parseWebpDimensions(buffer);
    case 'image/jpeg':
      return parseJpegDimensions(buffer);
  }
}

/**
 * Validate uploaded image bytes, MIME signature, size, and pixel dimensions.
 * Rejects SVG/HTML/polyglot/corrupt inputs and decompression-bomb dimensions.
 */
export function validateImageBuffer(
  buffer: Buffer,
  limits: ImageValidationLimits,
): ValidatedImageInfo {
  if (buffer.length === 0) {
    throw Errors.invalidImage('Uploaded file is empty.');
  }
  if (buffer.length > limits.maxBytes) {
    throw Errors.payloadTooLarge(limits.maxBytes);
  }

  const mimeType = detectMimeFromMagicBytes(buffer);
  if (!mimeType) {
    throw Errors.unsupportedMediaType();
  }

  const dimensions = parseImageDimensions(buffer, mimeType);
  if (!dimensions) {
    throw Errors.invalidImage('Image header is malformed or truncated.');
  }

  const { width, height } = dimensions;
  if (width > limits.maxWidth || height > limits.maxHeight) {
    throw Errors.invalidImage(
      `Image dimensions exceed maximum allowed size (${limits.maxWidth}x${limits.maxHeight}).`,
    );
  }
  if (width * height > limits.maxPixels) {
    throw Errors.invalidImage(
      `Image pixel count exceeds maximum allowed limit (${limits.maxPixels} pixels).`,
    );
  }

  return {
    mimeType,
    extension: ALLOWED_IMAGE_MIMES[mimeType],
    width,
    height,
  };
}

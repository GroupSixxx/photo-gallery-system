import { describe, expect, it } from 'vitest';
import {
  detectMimeFromMagicBytes,
  validateImageBuffer,
} from '../../src/utils/image-validator';
import {
  buildOriginalObjectKey,
  buildVariantObjectKey,
  sanitizeDisplayFilename,
} from '../../src/utils/object-keys';

/** Minimal valid 1x1 PNG buffer. */
function makePng(width = 1, height = 1): Buffer {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

/** Minimal valid JPEG header containing an SOF0 frame segment. */
function makeJpeg(width = 640, height = 480): Buffer {
  return Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 dummy
    0xff, 0xc0, 0x00, 0x0b, // SOF0 length=11
    0x08, // precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, // components
    0x01, 0x11, 0x00,
    0xff, 0xda, // SOS
  ]);
}

/** Minimal valid WebP VP8X header. */
function makeWebp(width = 800, height = 600): Buffer {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  buf.writeUIntLE(width - 1, 24, 3);
  buf.writeUIntLE(height - 1, 27, 3);
  return buf;
}

const limits = {
  maxBytes: 1024 * 1024,
  maxWidth: 4000,
  maxHeight: 4000,
  maxPixels: 16_000_000,
};

describe('image-validator', () => {
  it('detects JPEG, PNG, and WebP from magic bytes', () => {
    expect(detectMimeFromMagicBytes(makeJpeg())).toBe('image/jpeg');
    expect(detectMimeFromMagicBytes(makePng())).toBe('image/png');
    expect(detectMimeFromMagicBytes(makeWebp())).toBe('image/webp');
  });

  it('rejects SVG, HTML, and plain text even if renamed to .jpg', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const html = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');
    expect(() => validateImageBuffer(svg, limits)).toThrow(/JPEG, PNG, and WebP/);
    expect(() => validateImageBuffer(html, limits)).toThrow(/JPEG, PNG, and WebP/);
  });

  it('parses accurate dimensions for PNG, JPEG, and WebP', () => {
    expect(validateImageBuffer(makePng(120, 80), limits)).toEqual({
      mimeType: 'image/png',
      extension: 'png',
      width: 120,
      height: 80,
    });
    expect(validateImageBuffer(makeJpeg(1920, 1080), limits)).toEqual({
      mimeType: 'image/jpeg',
      extension: 'jpg',
      width: 1920,
      height: 1080,
    });
    expect(validateImageBuffer(makeWebp(800, 600), limits)).toEqual({
      mimeType: 'image/webp',
      extension: 'webp',
      width: 800,
      height: 600,
    });
  });

  it('rejects empty buffers, oversized files, and decompression-bomb dimensions', () => {
    expect(() => validateImageBuffer(Buffer.alloc(0), limits)).toThrow(/empty/);
    expect(() =>
      validateImageBuffer(makePng(10, 10), { ...limits, maxBytes: 10 }),
    ).toThrow(/maximum allowed size/);
    expect(() => validateImageBuffer(makePng(9000, 100), limits)).toThrow(/dimensions/);
    expect(() =>
      validateImageBuffer(makePng(4000, 4000), { ...limits, maxPixels: 1000 }),
    ).toThrow(/pixel count/);
  });

  it('rejects malformed or truncated image headers', () => {
    const truncatedPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(() => validateImageBuffer(truncatedPng, limits)).toThrow(/malformed/);
  });
});

describe('object-keys', () => {
  it('builds deterministic original and variant object keys', () => {
    expect(buildOriginalObjectKey('owner-1', 'media-1', 'jpg')).toBe(
      'originals/owner-1/media-1/original.jpg',
    );
    expect(buildVariantObjectKey('owner-1', 'media-1', 'thumbnail')).toBe(
      'variants/owner-1/media-1/thumbnail.webp',
    );
  });

  it('sanitizes untrusted display filenames against path traversal and control chars', () => {
    expect(sanitizeDisplayFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDisplayFilename('C:\\Users\\alice\\photo"bad\r\n.png')).toBe('photobad.png');
    expect(sanitizeDisplayFilename('..')).toBe('image');
    expect(sanitizeDisplayFilename('   ')).toBe('image');
  });
});

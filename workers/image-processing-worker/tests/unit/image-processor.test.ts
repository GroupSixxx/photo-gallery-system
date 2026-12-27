import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { generateVariants } from '../../src/processors/image.processor';

const options = {
  maxBytes: 1024 * 1024,
  maxPixels: 16_000_000,
  thumbnailMaxEdge: 320,
  thumbnailQuality: 80,
  displayMaxEdge: 1600,
  displayQuality: 82,
};

describe('generateVariants (Sharp pipeline)', () => {
  it('resizes large JPEG to thumbnail & display WebP variants without enlargement', async () => {
    const source = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: { r: 40, g: 120, b: 200 } },
    })
      .jpeg()
      .toBuffer();

    const variants = await generateVariants(source, ['thumbnail', 'display'], options);

    expect(variants).toHaveLength(2);
    const thumb = variants.find((v) => v.variant === 'thumbnail')!;
    const display = variants.find((v) => v.variant === 'display')!;

    expect(thumb.mimeType).toBe('image/webp');
    expect(thumb.width).toBe(320);
    expect(thumb.height).toBe(160);
    expect(display.mimeType).toBe('image/webp');
    expect(display.width).toBe(1600);
    expect(display.height).toBe(800);
  });

  it('does not enlarge small images and strips EXIF metadata from output', async () => {
    const source = await sharp({
      create: { width: 100, height: 80, channels: 3, background: { r: 200, g: 50, b: 50 } },
    })
      .withMetadata()
      .png()
      .toBuffer();

    const [thumb] = await generateVariants(source, ['thumbnail', 'thumbnail'], options);
    expect(thumb).toBeDefined();
    expect(thumb!.width).toBe(100);
    expect(thumb!.height).toBe(80);

    const outMeta = await sharp(thumb!.buffer).metadata();
    expect(outMeta.format).toBe('webp');
    expect(outMeta.exif).toBeUndefined();
  });

  it('rejects corrupt buffers, empty buffers, SVG, and oversized inputs permanently', async () => {
    await expect(generateVariants(Buffer.alloc(0), ['thumbnail'], options)).rejects.toMatchObject({
      code: 'IMAGE_CORRUPT',
      retryable: false,
    });

    await expect(
      generateVariants(Buffer.from('not-an-image'), ['thumbnail'], options),
    ).rejects.toMatchObject({
      code: 'IMAGE_CORRUPT',
      retryable: false,
    });

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    await expect(generateVariants(svg, ['thumbnail'], options)).rejects.toMatchObject({
      code: 'UNSUPPORTED_FORMAT',
      retryable: false,
    });

    await expect(
      generateVariants(Buffer.alloc(2048, 1), ['thumbnail'], { ...options, maxBytes: 100 }),
    ).rejects.toMatchObject({
      code: 'IMAGE_TOO_LARGE',
      retryable: false,
    });
  });
});

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildVariantObjectKey,
  isValidOriginalObjectKey,
} from '../../src/events/media-processing.schema';
import {
  computeRetryDelayMs,
  getDlqName,
  getRetryCount,
  getRetryQueueName,
} from '../../src/utils/retry';

describe('retry & queue naming helpers', () => {
  it('computes bounded exponential backoff with jitter', () => {
    expect(computeRetryDelayMs(1, { baseMs: 1000, maxMs: 600_000, random: () => 1 })).toBe(1000);
    expect(computeRetryDelayMs(3, { baseMs: 1000, maxMs: 600_000, random: () => 1 })).toBe(4000);
    expect(computeRetryDelayMs(3, { baseMs: 1000, maxMs: 600_000, random: () => 0 })).toBe(2000);
    expect(computeRetryDelayMs(20, { baseMs: 1000, maxMs: 600_000, random: () => 1 })).toBe(
      600_000,
    );
  });

  it('reads x-retry-count safely and builds queue names', () => {
    expect(getRetryCount(undefined)).toBe(0);
    expect(getRetryCount({ 'x-retry-count': 2 })).toBe(2);
    expect(getRetryCount({ 'x-retry-count': -1 })).toBe(0);
    expect(getRetryQueueName('q.image-processing-worker.media-events', 2)).toBe(
      'q.image-processing-worker.media-events.retry.2',
    );
    expect(getDlqName('q.image-processing-worker.media-events')).toBe(
      'q.image-processing-worker.media-events.dlq',
    );
  });

  it('validates originalObjectKey prefix and builds deterministic variant keys', () => {
    const ownerId = randomUUID();
    const mediaId = randomUUID();
    expect(
      isValidOriginalObjectKey(`originals/${ownerId}/${mediaId}/original.png`, ownerId, mediaId),
    ).toBe(true);
    expect(
      isValidOriginalObjectKey(`variants/${ownerId}/${mediaId}/thumbnail.webp`, ownerId, mediaId),
    ).toBe(false);
    expect(buildVariantObjectKey(ownerId, mediaId, 'display')).toBe(
      `variants/${ownerId}/${mediaId}/display.webp`,
    );
  });
});

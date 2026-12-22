import { describe, expect, it } from 'vitest';
import {
  isPermanentOutboxError,
  PermanentOutboxError,
} from '../../src/events/outbox-errors';
import {
  computeBackoffDelayMs,
  formatOutboxError,
  sanitizeErrorMessage,
} from '../../src/events/outbox-retry';

describe('Outbox retry and error utilities', () => {
  it('computes bounded exponential backoff with jitter', () => {
    const low = computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 60_000, random: () => 0 });
    const high = computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 60_000, random: () => 1 });
    expect(low).toBe(500);
    expect(high).toBe(1000);

    const capped = computeBackoffDelayMs(20, { baseMs: 1000, maxMs: 5_000, random: () => 1 });
    expect(capped).toBe(5_000);
  });

  it('sanitizes credentials from outbox errors', () => {
    const cleaned = sanitizeErrorMessage('amqps://user:secret@broker:5671 failed');
    expect(cleaned).toBe('[redacted-url] failed');
    expect(formatOutboxError(new PermanentOutboxError('INVALID_PAYLOAD', 'boom'))).toBe(
      'INVALID_PAYLOAD: boom',
    );
    expect(isPermanentOutboxError(new PermanentOutboxError('INVALID_PAYLOAD', 'bad'))).toBe(true);
    expect(isPermanentOutboxError(new Error('transient'))).toBe(false);
  });
});

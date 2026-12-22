import { describe, expect, it } from 'vitest';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import {
  computeBackoffDelayMs,
  formatOutboxError,
  sanitizeErrorMessage,
} from '../../src/events/outbox-retry';

describe('Outbox retry/backoff helpers', () => {
  it('computes capped jittered exponential backoff in the upper half window', () => {
    expect(
      computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 600_000, random: () => 0 }),
    ).toBe(500);
    expect(
      computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 600_000, random: () => 1 }),
    ).toBe(1000);
    expect(
      computeBackoffDelayMs(3, { baseMs: 1000, maxMs: 600_000, random: () => 1 }),
    ).toBe(4000);
    expect(
      computeBackoffDelayMs(30, { baseMs: 1000, maxMs: 600_000, random: () => 1 }),
    ).toBe(600_000);
    expect(
      computeBackoffDelayMs(Number.NaN, { baseMs: 1000, maxMs: 1000, random: () => 0.5 }),
    ).toBe(750);
    expect(
      computeBackoffDelayMs(-5, { baseMs: 100, maxMs: 1000, random: () => 0 }),
    ).toBe(50);
  });

  it('sanitizes connection strings, credentials and control characters', () => {
    const sanitized = sanitizeErrorMessage(
      'connect ECONNREFUSED postgresql://user:secret@db:5432/album_db password=hunter2\n\t token=abc',
    );
    expect(sanitized).not.toContain('secret');
    expect(sanitized).not.toContain('hunter2');
    expect(sanitized).not.toContain('\n');
    expect(sanitized).toContain('[redacted-url]');
    expect(sanitized).toContain('password=[redacted]');
    expect(sanitizeErrorMessage('')).toBe('Unknown error');
    expect(sanitizeErrorMessage(new Error(''))).toBe('Unknown error');
  });

  it('truncates long errors and formats permanent vs transient failures', () => {
    const long = sanitizeErrorMessage(new Error('x'.repeat(1000)));
    expect(long.length).toBe(500);
    expect(formatOutboxError(new PermanentOutboxError('INVALID_PAYLOAD', 'bad payload'))).toBe(
      'INVALID_PAYLOAD: bad payload',
    );
    expect(formatOutboxError(new Error('broker nack'))).toBe('PUBLISH_FAILED: broker nack');
  });
});

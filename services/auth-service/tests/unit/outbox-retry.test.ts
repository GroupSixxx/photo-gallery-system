import { describe, expect, it } from 'vitest';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import {
  computeBackoffDelayMs,
  formatOutboxError,
  sanitizeErrorMessage,
} from '../../src/events/outbox-retry';

describe('outbox retry helpers', () => {
  it('computes bounded exponential backoff with jitter over the upper half window', () => {
    const options = { baseMs: 1_000, maxMs: 600_000 };

    expect(computeBackoffDelayMs(1, { ...options, random: () => 0 })).toBe(500);
    expect(computeBackoffDelayMs(1, { ...options, random: () => 1 })).toBe(1_000);
    expect(computeBackoffDelayMs(2, { ...options, random: () => 0 })).toBe(1_000);
    expect(computeBackoffDelayMs(2, { ...options, random: () => 1 })).toBe(2_000);
    expect(computeBackoffDelayMs(3, { ...options, random: () => 0.5 })).toBe(3_000);
    // Capped at maxMs even for very large attempt numbers.
    expect(computeBackoffDelayMs(99, { ...options, random: () => 1 })).toBe(600_000);
    expect(computeBackoffDelayMs(99, { ...options, random: () => 0 })).toBe(300_000);
  });

  it('normalizes invalid attempt numbers and random values defensively', () => {
    const options = { baseMs: 1_000, maxMs: 10_000, random: () => 2 };
    expect(computeBackoffDelayMs(0, options)).toBe(1_000);
    expect(computeBackoffDelayMs(Number.NaN, options)).toBe(1_000);
    expect(computeBackoffDelayMs(1, { ...options, random: () => -1 })).toBe(500);
  });

  it('sanitizes connection strings, credential-like fragments and control characters', () => {
    const sanitized = sanitizeErrorMessage(
      new Error(
        'Connect failed amqp://user:super-secret@rabbitmq:5672/vhost\npassword=hunter2 token: abc123',
      ),
    );
    expect(sanitized).not.toContain('super-secret');
    expect(sanitized).not.toContain('hunter2');
    expect(sanitized).not.toContain('abc123');
    expect(sanitized).toContain('[redacted-url]');
    expect(sanitized).not.toMatch(/[\r\n\t]/);
  });

  it('truncates very long error messages and handles empty errors', () => {
    const long = sanitizeErrorMessage('x'.repeat(2_000));
    expect(long.length).toBeLessThanOrEqual(500);
    expect(sanitizeErrorMessage(new Error(''))).toBe('Unknown error');
    expect(sanitizeErrorMessage('')).toBe('Unknown error');
  });

  it('formats permanent and transient errors with stable prefixes', () => {
    const permanent = formatOutboxError(new PermanentOutboxError('INVALID_PAYLOAD', 'bad field'));
    expect(permanent).toBe('INVALID_PAYLOAD: bad field');

    const transient = formatOutboxError(new Error('channel closed'));
    expect(transient).toBe('PUBLISH_FAILED: channel closed');
  });
});

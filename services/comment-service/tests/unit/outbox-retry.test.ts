import { describe, expect, it } from 'vitest';
import { PermanentOutboxError } from '../../src/events/outbox-errors';
import {
  computeBackoffDelayMs,
  formatOutboxError,
  sanitizeErrorMessage,
} from '../../src/events/outbox-retry';

describe('Outbox retry helpers', () => {
  it('computes bounded exponential backoff with jitter', () => {
    expect(computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 10_000, random: () => 0 })).toBe(500);
    expect(computeBackoffDelayMs(1, { baseMs: 1000, maxMs: 10_000, random: () => 1 })).toBe(1000);
    expect(computeBackoffDelayMs(3, { baseMs: 1000, maxMs: 10_000, random: () => 1 })).toBe(4000);
    expect(computeBackoffDelayMs(10, { baseMs: 1000, maxMs: 10_000, random: () => 1 })).toBe(
      10_000,
    );
  });

  it('redacts connection URLs and credentials before storing error text', () => {
    const raw =
      'connect ECONNREFUSED amqp://user:pass@rabbitmq:5672 password=secret\n\ttoken=abc';
    const sanitized = sanitizeErrorMessage(new Error(raw));

    expect(sanitized).toContain('[redacted-url]');
    expect(sanitized).toContain('password=[redacted]');
    expect(sanitized).toContain('token=[redacted]');
    expect(sanitized).not.toContain('pass@');

    expect(
      formatOutboxError(new PermanentOutboxError('INVALID_PAYLOAD', 'Bad targetId')),
    ).toBe('INVALID_PAYLOAD: Bad targetId');
  });
});

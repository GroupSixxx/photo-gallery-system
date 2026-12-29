import { describe, expect, it } from 'vitest';
import {
  computeRetryDelayMs,
  getDlqName,
  getRetryCount,
  getRetryQueueName,
} from '../../src/utils/retry';

describe('Auth event consumer retry helpers', () => {
  it('computes exponential backoff with upper-half jitter and a cap', () => {
    expect(computeRetryDelayMs(1, { baseMs: 1000, maxMs: 600000, random: () => 0 })).toBe(500);
    expect(computeRetryDelayMs(1, { baseMs: 1000, maxMs: 600000, random: () => 1 })).toBe(1000);
    expect(computeRetryDelayMs(2, { baseMs: 1000, maxMs: 600000, random: () => 0 })).toBe(1000);
    expect(computeRetryDelayMs(2, { baseMs: 1000, maxMs: 600000, random: () => 1 })).toBe(2000);
    expect(computeRetryDelayMs(3, { baseMs: 1000, maxMs: 600000, random: () => 0.5 })).toBe(3000);
    expect(computeRetryDelayMs(20, { baseMs: 1000, maxMs: 600000, random: () => 1 })).toBe(600000);
    expect(computeRetryDelayMs(20, { baseMs: 1000, maxMs: 600000, random: () => 0 })).toBe(300000);
    expect(computeRetryDelayMs(0, { baseMs: 1000, maxMs: 600000, random: () => 1 })).toBe(1000);
    expect(computeRetryDelayMs(Number.NaN, { baseMs: 1000, maxMs: 600000, random: () => 1 })).toBe(
      1000,
    );
    expect(computeRetryDelayMs(2, { baseMs: 100, maxMs: 50, random: () => 1 })).toBe(50);
  });

  it('reads valid retry counts and defaults invalid/missing headers to zero', () => {
    expect(getRetryCount(undefined)).toBe(0);
    expect(getRetryCount({})).toBe(0);
    expect(getRetryCount({ 'x-retry-count': 0 })).toBe(0);
    expect(getRetryCount({ 'x-retry-count': 3 })).toBe(3);
    expect(getRetryCount({ 'x-retry-count': -1 })).toBe(0);
    expect(getRetryCount({ 'x-retry-count': 1.5 })).toBe(0);
    expect(getRetryCount({ 'x-retry-count': '2' })).toBe(0);
    expect(getRetryCount({ 'x-retry-count': null })).toBe(0);
  });

  it('uses the agreed retry and DLQ queue names', () => {
    const queue = 'q.user-service.auth-events';
    expect(getRetryQueueName(queue, 1)).toBe('q.user-service.auth-events.retry.1');
    expect(getRetryQueueName(queue, 5)).toBe('q.user-service.auth-events.retry.5');
    expect(getDlqName(queue)).toBe('q.user-service.auth-events.dlq');
  });
});

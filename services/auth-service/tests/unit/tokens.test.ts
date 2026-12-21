import { describe, expect, it } from 'vitest';
import {
  generateOpaqueToken,
  hashToken,
  isExpired,
  secondsFromNow,
  timingSafeCompare,
} from '../../src/utils/tokens';

describe('opaque token utilities', () => {
  it('generates URL-safe tokens with the expected entropy', () => {
    const first = generateOpaqueToken(32);
    const second = generateOpaqueToken(32);

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first.length).toBeGreaterThanOrEqual(43);
  });

  it('hashes tokens deterministically to a 64-char SHA-256 hex digest', () => {
    const token = generateOpaqueToken();
    const hash = hashToken(token);

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashToken(token)).toBe(hash);
    expect(hashToken(`${token}x`)).not.toBe(hash);
    expect(hash).not.toContain(token);
  });

  it('compares digests in constant time and safely handles length mismatch', () => {
    const a = hashToken('token-a');
    const b = hashToken('token-b');

    expect(timingSafeCompare(a, a)).toBe(true);
    expect(timingSafeCompare(a, b)).toBe(false);
    expect(timingSafeCompare(a, `${a}extra`)).toBe(false);
  });

  it('treats a date equal to now or in the past as expired', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');

    expect(isExpired(new Date('2026-01-01T00:00:00.000Z'), now)).toBe(true);
    expect(isExpired(new Date('2025-12-31T23:59:59.999Z'), now)).toBe(true);
    expect(isExpired(new Date('2026-01-01T00:00:00.001Z'), now)).toBe(false);
  });

  it('computes future timestamps from seconds', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(secondsFromNow(3600, now).toISOString()).toBe('2026-01-01T01:00:00.000Z');
  });
});

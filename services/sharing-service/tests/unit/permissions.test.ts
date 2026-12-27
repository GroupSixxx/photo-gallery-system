import { describe, expect, it } from 'vitest';
import {
  generateShareToken,
  hashShareToken,
  hasRequiredPermission,
  maxSharePermission,
  permissionRank,
} from '../../src/utils/permissions';

describe('Permission and share token utilities', () => {
  it('generates distinct URL-safe tokens and deterministic SHA-256 hex digests', () => {
    const tokenA = generateShareToken();
    const tokenB = generateShareToken();

    expect(tokenA).not.toBe(tokenB);
    expect(tokenA.length).toBeGreaterThanOrEqual(32);

    const hashA1 = hashShareToken(tokenA);
    const hashA2 = hashShareToken(tokenA);
    const hashB = hashShareToken(tokenB);

    expect(hashA1).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(hashB);
  });

  it('orders permissions VIEW < COMMENT < EDIT', () => {
    expect(permissionRank('VIEW')).toBeLessThan(permissionRank('COMMENT'));
    expect(permissionRank('COMMENT')).toBeLessThan(permissionRank('EDIT'));
  });

  it('enforces hierarchical permission checks', () => {
    expect(hasRequiredPermission('VIEW', 'VIEW')).toBe(true);
    expect(hasRequiredPermission('VIEW', 'COMMENT')).toBe(false);
    expect(hasRequiredPermission('VIEW', 'EDIT')).toBe(false);

    expect(hasRequiredPermission('COMMENT', 'VIEW')).toBe(true);
    expect(hasRequiredPermission('COMMENT', 'COMMENT')).toBe(true);
    expect(hasRequiredPermission('COMMENT', 'EDIT')).toBe(false);

    expect(hasRequiredPermission('EDIT', 'VIEW')).toBe(true);
    expect(hasRequiredPermission('EDIT', 'COMMENT')).toBe(true);
    expect(hasRequiredPermission('EDIT', 'EDIT')).toBe(true);
  });

  it('returns the highest permission between two nullable grants', () => {
    expect(maxSharePermission(null, null)).toBeNull();
    expect(maxSharePermission('VIEW', null)).toBe('VIEW');
    expect(maxSharePermission(null, 'COMMENT')).toBe('COMMENT');
    expect(maxSharePermission('VIEW', 'EDIT')).toBe('EDIT');
    expect(maxSharePermission('EDIT', 'COMMENT')).toBe('EDIT');
  });
});

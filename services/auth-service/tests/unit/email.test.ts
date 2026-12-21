import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../src/utils/email';

describe('normalizeEmail', () => {
  it('trims surrounding whitespace and lower-cases the whole address', () => {
    expect(normalizeEmail('  Alice.Smith@Example.COM ')).toBe('alice.smith@example.com');
  });

  it('preserves dots and plus tags because they are provider-specific semantics', () => {
    expect(normalizeEmail('Alice+Photos@Example.com')).toBe('alice+photos@example.com');
  });

  it('is idempotent', () => {
    const once = normalizeEmail('Bob@Example.com');
    expect(normalizeEmail(once)).toBe(once);
  });
});

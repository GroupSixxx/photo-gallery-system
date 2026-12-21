import { describe, expect, it } from 'vitest';
import { getDummyPasswordHash, hashPassword, verifyPassword } from '../../src/utils/password';

describe('password hashing', () => {
  it('hashes a password with bcrypt and never returns the plaintext', async () => {
    const hash = await hashPassword('CorrectHorse1');

    expect(hash).not.toBe('CorrectHorse1');
    expect(hash.startsWith('$2')).toBe(true);
    expect(hash.length).toBeGreaterThan(50);
  });

  it('produces a different salt for each hash of the same password', async () => {
    const first = await hashPassword('CorrectHorse1');
    const second = await hashPassword('CorrectHorse1');

    expect(first).not.toBe(second);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('CorrectHorse1');

    await expect(verifyPassword('CorrectHorse1', hash)).resolves.toBe(true);
    await expect(verifyPassword('WrongHorse1', hash)).resolves.toBe(false);
  });

  it('treats a malformed stored hash as a failed verification', async () => {
    await expect(verifyPassword('CorrectHorse1', 'not-a-bcrypt-hash')).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', '')).resolves.toBe(false);
  });

  it('exposes a stable dummy hash for timing equalization on unknown emails', async () => {
    const first = await getDummyPasswordHash();
    const second = await getDummyPasswordHash();

    expect(first).toBe(second);
    expect(first.startsWith('$2')).toBe(true);
  });
});

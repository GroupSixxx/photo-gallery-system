import bcrypt from 'bcryptjs';
import { config } from '../config';

/**
 * Password hashing helpers backed by bcrypt.
 *
 * bcryptjs is used instead of the native `bcrypt` addon so the Alpine Docker
 * image needs no C/C++ toolchain and builds deterministically. It implements
 * the same bcrypt algorithm and cost-factor semantics.
 *
 * bcrypt only considers the first 72 bytes of a password; the validators cap
 * password length accordingly so two different long passwords can never
 * silently hash identically.
 */

export async function hashPassword(plainTextPassword: string): Promise<string> {
  return bcrypt.hash(plainTextPassword, config.BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(
  plainTextPassword: string,
  passwordHash: string,
): Promise<boolean> {
  try {
    return await bcrypt.compare(plainTextPassword, passwordHash);
  } catch {
    // A malformed stored hash must count as a failed verification, not a crash.
    return false;
  }
}

let dummyHashPromise: Promise<string> | null = null;

/**
 * Lazily computed hash used to equalize timing on unknown-email login attempts
 * (prevents a timing side channel that would reveal registered emails).
 */
export async function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash('not-a-real-password-placeholder', config.BCRYPT_SALT_ROUNDS);
  }
  return dummyHashPromise;
}

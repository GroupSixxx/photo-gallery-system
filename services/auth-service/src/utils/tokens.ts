import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Generate a cryptographically secure opaque token (URL-safe base64).
 * Used for refresh tokens, email verification tokens and password reset tokens.
 */
export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

/**
 * Hash an opaque token with SHA-256 before persisting or looking it up.
 *
 * The tokens carry 256 bits of entropy, so a fast deterministic hash is
 * appropriate here (unlike passwords, which need bcrypt): the database only
 * ever stores hashes, so a database leak does not expose usable tokens.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time comparison for two equal-length hex digests. */
export function timingSafeCompare(a: string, b: string): boolean {
  const bufferA = Buffer.from(a, 'utf8');
  const bufferB = Buffer.from(b, 'utf8');
  if (bufferA.length !== bufferB.length) {
    return false;
  }
  return timingSafeEqual(bufferA, bufferB);
}

/** Return true when `date` is at or before `now` (expired tokens are unusable). */
export function isExpired(date: Date, now: Date = new Date()): boolean {
  return date.getTime() <= now.getTime();
}

/** Compute a future timestamp `seconds` from now. */
export function secondsFromNow(seconds: number, now: Date = new Date()): Date {
  return new Date(now.getTime() + seconds * 1000);
}

import { isPermanentOutboxError, PermanentOutboxError } from './outbox-errors';

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  random?: () => number;
}

const MAX_SAFE_BACKOFF_EXPONENT = 30;
const MAX_ERROR_LENGTH = 500;

/**
 * Exponential backoff with jitter.
 *
 * `attempt` is the attempt that just failed (1 for the initial attempt). The
 * unjittered delay is base * 2^(attempt - 1), capped at maxMs; jitter selects
 * a value in the upper half of that window to spread out concurrent workers
 * without making delays trivially zero.
 */
export function computeBackoffDelayMs(attempt: number, options: BackoffOptions): number {
  const random = options.random ?? Math.random;
  const safeAttempt = Number.isFinite(attempt) && attempt >= 1 ? Math.floor(attempt) : 1;
  const exponent = Math.min(safeAttempt - 1, MAX_SAFE_BACKOFF_EXPONENT);
  const exponential = options.baseMs * 2 ** exponent;
  const capped = Math.max(0, Math.min(options.maxMs, exponential));
  const minimum = capped / 2;
  const randomValue = Math.min(1, Math.max(0, random()));
  const delay = Math.floor(minimum + randomValue * (capped - minimum));
  return Math.min(options.maxMs, Math.max(0, delay));
}

/**
 * Remove connection strings and credential-like fragments before persisting
 * or logging an error reason. The returned string is bounded in length.
 */
export function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const sanitized = raw
    .replace(/\b(?:amqps?|postgres(?:ql)?):\/\/[^\s'"]+/gi, '[redacted-url]')
    .replace(/\b(authorization|password|passwd|secret|token|credential)s?\s*[:=]\s*[^\s,;'"]+/gi, '$1=[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (sanitized.length === 0) {
    return 'Unknown error';
  }
  return sanitized.slice(0, MAX_ERROR_LENGTH);
}

export function formatOutboxError(error: unknown): string {
  if (isPermanentOutboxError(error)) {
    return sanitizeErrorMessage(`${error.code}: ${error.message}`);
  }
  const sanitized = sanitizeErrorMessage(error);
  return sanitizeErrorMessage(`PUBLISH_FAILED: ${sanitized}`);
}

export { PermanentOutboxError, isPermanentOutboxError };

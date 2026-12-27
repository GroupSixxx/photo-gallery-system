import { isPermanentOutboxError } from './outbox-errors';

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  random?: () => number;
}

const MAX_SAFE_BACKOFF_EXPONENT = 30;
const MAX_ERROR_LENGTH = 500;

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

export function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const sanitized = raw
    .replace(/\b(?:amqps?|postgres(?:ql)?):\/\/[^\s'"]+/gi, '[redacted-url]')
    .replace(
      /\b(authorization|password|passwd|secret|token|credential|accesskey|secretkey)s?\s*[:=]\s*[^\s,;'"]+/gi,
      '$1=[redacted]',
    )
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  return sanitized.length === 0 ? 'Unknown error' : sanitized.slice(0, MAX_ERROR_LENGTH);
}

export function formatOutboxError(error: unknown): string {
  if (isPermanentOutboxError(error)) {
    return sanitizeErrorMessage(`${error.code}: ${error.message}`);
  }
  return sanitizeErrorMessage(`PUBLISH_FAILED: ${sanitizeErrorMessage(error)}`);
}

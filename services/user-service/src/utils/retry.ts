/**
 * Consumer retry helpers matching the shared D-06 draft baseline and the
 * existing Reporting Service/Image Processing Worker conventions.
 *
 * `retryAttempt` is 1 for the first retry after the initial delivery. Delays
 * use exponential backoff (base * 2^(attempt-1), capped at maxMs) with jitter
 * in the upper half of the window.
 */
export function computeRetryDelayMs(
  retryAttempt: number,
  options: { baseMs: number; maxMs: number; random?: () => number },
): number {
  const random = options.random ?? Math.random;
  const safe = Number.isFinite(retryAttempt) && retryAttempt >= 1 ? Math.floor(retryAttempt) : 1;
  const capped = Math.max(0, Math.min(options.maxMs, options.baseMs * 2 ** Math.min(safe - 1, 30)));
  const min = capped / 2;
  const jitter = Math.min(1, Math.max(0, random()));
  return Math.min(options.maxMs, Math.max(0, Math.floor(min + jitter * (capped - min))));
}

export function getRetryCount(headers: Record<string, unknown> | undefined): number {
  const value = headers?.['x-retry-count'];
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

export const getRetryQueueName = (mainQueue: string, attempt: number): string =>
  `${mainQueue}.retry.${attempt}`;

export const getDlqName = (mainQueue: string): string => `${mainQueue}.dlq`;

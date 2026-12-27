export interface RetryDelayOptions {
  baseMs: number;
  maxMs: number;
  random?: () => number;
}

const MAX_EXPONENT = 30;

/**
 * Exponential backoff with jitter for retry queues (D-06).
 * `retryAttempt` is 1 for the first retry (after the initial delivery attempt fails).
 */
export function computeRetryDelayMs(retryAttempt: number, options: RetryDelayOptions): number {
  const random = options.random ?? Math.random;
  const safeAttempt = Number.isFinite(retryAttempt) && retryAttempt >= 1 ? Math.floor(retryAttempt) : 1;
  const exponent = Math.min(safeAttempt - 1, MAX_EXPONENT);
  const exponential = options.baseMs * 2 ** exponent;
  const capped = Math.max(0, Math.min(options.maxMs, exponential));
  const minimum = capped / 2;
  const jitter = Math.min(1, Math.max(0, random()));
  return Math.min(options.maxMs, Math.max(0, Math.floor(minimum + jitter * (capped - minimum))));
}

/**
 * Read the current retry count from AMQP headers (0 for the initial delivery).
 */
export function getRetryCount(headers: Record<string, unknown> | undefined): number {
  if (!headers) {
    return 0;
  }
  const value = headers['x-retry-count'];
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return value;
  }
  return 0;
}

export function getRetryQueueName(mainQueue: string, retryAttempt: number): string {
  return `${mainQueue}.retry.${retryAttempt}`;
}

export function getDlqName(mainQueue: string): string {
  return `${mainQueue}.dlq`;
}

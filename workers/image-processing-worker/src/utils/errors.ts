export type SafeFailureCode =
  | 'INVALID_EVENT'
  | 'INVALID_OBJECT_KEY'
  | 'UNSUPPORTED_FORMAT'
  | 'IMAGE_CORRUPT'
  | 'IMAGE_TOO_LARGE'
  | 'ORIGINAL_NOT_FOUND'
  | 'STORAGE_UNAVAILABLE'
  | 'CALLBACK_REJECTED'
  | 'CALLBACK_UNAVAILABLE'
  | 'PROCESSING_FAILED';

/**
 * Typed error distinguishing permanent failures (no retry; emit FAILED / DLQ)
 * from transient failures (bounded exponential backoff retry via RabbitMQ).
 */
export class ProcessingError extends Error {
  readonly code: SafeFailureCode;
  readonly retryable: boolean;

  constructor(code: SafeFailureCode, message: string, retryable: boolean) {
    super(message);
    this.name = 'ProcessingError';
    this.code = code;
    this.retryable = retryable;
  }
}

export function isProcessingError(error: unknown): error is ProcessingError {
  return error instanceof ProcessingError;
}

export function classifyError(error: unknown): ProcessingError {
  if (isProcessingError(error)) {
    return error;
  }
  const message = error instanceof Error ? error.message : 'Unexpected processing failure';
  return new ProcessingError('PROCESSING_FAILED', message.slice(0, 200), true);
}

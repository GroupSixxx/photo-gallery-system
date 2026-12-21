/**
 * Raised for outbox rows whose stored envelope cannot be serialized or is
 * structurally invalid. These failures are permanent: retrying the same row
 * can never succeed, so the dispatcher marks it FAILED immediately.
 */
export class PermanentOutboxError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PermanentOutboxError';
    this.code = code;
  }
}

export function isPermanentOutboxError(error: unknown): error is PermanentOutboxError {
  return error instanceof PermanentOutboxError;
}

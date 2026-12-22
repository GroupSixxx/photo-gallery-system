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

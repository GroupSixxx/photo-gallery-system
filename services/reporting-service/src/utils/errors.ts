export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(statusCode: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  validation: (details?: unknown): AppError =>
    new AppError(400, 'VALIDATION_ERROR', 'Request validation failed.', details),
  unauthenticated: (): AppError =>
    new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'),
  tokenExpired: (): AppError =>
    new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired.'),
  internal: (): AppError =>
    new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

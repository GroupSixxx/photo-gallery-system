export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INVALID_IMAGE'
  | 'STORAGE_ERROR'
  | 'SERVICE_UNAVAILABLE'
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
  validation: (details?: unknown, message = 'Request validation failed.'): AppError =>
    new AppError(400, 'VALIDATION_ERROR', message, details),

  unauthenticated: (message = 'Authentication is required.'): AppError =>
    new AppError(401, 'UNAUTHENTICATED', message),

  tokenExpired: (): AppError =>
    new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired.'),

  forbidden: (message = 'You do not have permission to access this resource.'): AppError =>
    new AppError(403, 'FORBIDDEN', message),

  notFound: (message = 'Media item not found.'): AppError =>
    new AppError(404, 'NOT_FOUND', message),

  conflict: (message: string): AppError =>
    new AppError(409, 'CONFLICT', message),

  payloadTooLarge: (maxBytes: number): AppError =>
    new AppError(
      413,
      'PAYLOAD_TOO_LARGE',
      `Uploaded file exceeds the maximum allowed size of ${maxBytes} bytes.`,
    ),

  unsupportedMediaType: (
    message = 'Only JPEG, PNG, and WebP images are supported.',
  ): AppError => new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', message),

  invalidImage: (message = 'Uploaded file is not a valid image.'): AppError =>
    new AppError(400, 'INVALID_IMAGE', message),

  storageError: (): AppError =>
    new AppError(503, 'STORAGE_ERROR', 'Object storage is temporarily unavailable.'),

  serviceUnavailable: (message = 'Service is temporarily unavailable.'): AppError =>
    new AppError(503, 'SERVICE_UNAVAILABLE', message),

  internal: (): AppError =>
    new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

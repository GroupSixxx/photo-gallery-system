/**
 * Error codes exposed in API responses. Clients can branch on these stable
 * machine-readable codes while human-readable messages stay presentation-only.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'ALBUM_NOT_FOUND'
  | 'MEDIA_NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_ERROR';

/**
 * Operational error that the centralized error handler knows how to translate
 * into an HTTP response. Internal details (e.g. database errors) must not be
 * placed in `message`; log them separately instead.
 */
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

  forbidden: (message = 'You do not have permission to access this resource.'): AppError =>
    new AppError(403, 'FORBIDDEN', message),

  notFound: (message = 'Resource not found.'): AppError =>
    new AppError(404, 'NOT_FOUND', message),

  albumNotFound: (message = 'Album not found.'): AppError =>
    new AppError(404, 'ALBUM_NOT_FOUND', message),

  mediaNotFound: (message = 'Media item not found.'): AppError =>
    new AppError(404, 'MEDIA_NOT_FOUND', message),

  conflict: (message = 'Request conflicts with the current resource state.'): AppError =>
    new AppError(409, 'CONFLICT', message),

  payloadTooLarge: (): AppError =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.'),

  rateLimited: (): AppError =>
    new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'),

  serviceUnavailable: (message = 'Service is temporarily unavailable.'): AppError =>
    new AppError(503, 'SERVICE_UNAVAILABLE', message),

  internal: (): AppError =>
    new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

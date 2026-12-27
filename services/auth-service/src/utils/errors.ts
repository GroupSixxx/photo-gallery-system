/**
 * Error codes exposed in API responses. Clients can branch on these stable
 * machine-readable codes while human-readable messages stay presentation-only.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'INVALID_CREDENTIALS'
  | 'EMAIL_NOT_VERIFIED'
  | 'ACCOUNT_NOT_ACTIVE'
  | 'EMAIL_ALREADY_REGISTERED'
  | 'INVALID_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_ALREADY_USED'
  | 'INVALID_REFRESH_TOKEN'
  | 'REFRESH_TOKEN_REUSE'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'EMAIL_DELIVERY_FAILED'
  | 'NOT_FOUND'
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

  /**
   * Used for both unknown email and wrong password so responses do not reveal
   * whether an account exists (account-enumeration protection).
   */
  invalidCredentials: (): AppError =>
    new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'),

  emailNotVerified: (): AppError =>
    new AppError(403, 'EMAIL_NOT_VERIFIED', 'Email address has not been verified.'),

  accountNotActive: (): AppError =>
    new AppError(403, 'ACCOUNT_NOT_ACTIVE', 'This account is not active.'),

  emailAlreadyRegistered: (): AppError =>
    new AppError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.'),

  invalidToken: (): AppError => new AppError(400, 'INVALID_TOKEN', 'The token is invalid.'),

  tokenExpired: (): AppError => new AppError(400, 'TOKEN_EXPIRED', 'The token has expired.'),

  tokenAlreadyUsed: (): AppError =>
    new AppError(409, 'TOKEN_ALREADY_USED', 'The token has already been used.'),

  invalidRefreshToken: (): AppError =>
    new AppError(401, 'INVALID_REFRESH_TOKEN', 'The refresh token is invalid or expired.'),

  refreshTokenReuse: (): AppError =>
    new AppError(
      401,
      'REFRESH_TOKEN_REUSE',
      'Refresh token reuse was detected. The session has been revoked.',
    ),

  unauthenticated: (): AppError =>
    new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.'),

  forbidden: (message = 'You do not have permission to perform this action.'): AppError =>
    new AppError(403, 'FORBIDDEN', message),

  notFound: (message = 'Resource not found.'): AppError =>
    new AppError(404, 'NOT_FOUND', message),

  rateLimited: (): AppError =>
    new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'),

  emailDeliveryFailed: (): AppError =>
    new AppError(
      503,
      'EMAIL_DELIVERY_FAILED',
      'The account was created, but the verification email could not be sent. Request a new verification email to retry.',
    ),

  serviceUnavailable: (): AppError =>
    new AppError(503, 'SERVICE_UNAVAILABLE', 'Service is temporarily unavailable.'),

  internal: (): AppError =>
    new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.'),
};

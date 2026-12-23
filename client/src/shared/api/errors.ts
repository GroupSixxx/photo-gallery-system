export interface ApiErrorInput {
  status: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

/**
 * Normalized error thrown by the shared HTTP client for every non-2xx response
 * or network failure. Features display `message` and can branch on `code`.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(input: ApiErrorInput) {
    super(input.message);
    this.name = 'ApiError';
    this.status = input.status;
    this.code = input.code;
    this.details = input.details;
    this.requestId = input.requestId;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function createNetworkError(): ApiError {
  return new ApiError({
    status: 0,
    code: 'NETWORK_ERROR',
    message: 'Unable to reach the server. Check your connection and try again.',
  });
}

import type { AccessTokenClaims } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      /** Verified access-token context, set by the authenticate middleware. */
      auth?: AccessTokenClaims;
      /** Correlation id assigned by requestContext middleware. */
      requestId?: string;
      /** Parsed query object produced by validateQuery middleware. */
      validatedQuery?: unknown;
    }
  }
}

export {};

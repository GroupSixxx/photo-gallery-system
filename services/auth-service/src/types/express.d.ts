import type { AccessTokenClaims } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      /** Authenticated access-token claims, set by the authenticate middleware. */
      auth?: AccessTokenClaims;
      /** Correlation id assigned by requestContext middleware. */
      requestId?: string;
    }
  }
}

export {};

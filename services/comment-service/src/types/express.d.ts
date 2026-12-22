import type { AccessTokenClaims } from '../utils/jwt';

declare module 'express-serve-static-core' {
  interface Request {
    requestId?: string;
    auth?: AccessTokenClaims;
    /** Populated by `validateQuery`; Express exposes `req.query` as a getter. */
    validatedQuery?: unknown;
  }
}

export {};

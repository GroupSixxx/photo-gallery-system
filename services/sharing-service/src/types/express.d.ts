import type { AccessTokenClaims } from '../utils/jwt';

declare module 'express-serve-static-core' {
  interface Request {
    requestId?: string;
    auth?: AccessTokenClaims;
    validatedQuery?: unknown;
  }
}

export {};

import type { AccessTokenClaims } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AccessTokenClaims;
    }
  }
}

export {};

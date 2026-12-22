import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../src/config';

export interface SignTestTokenOptions {
  sub?: string;
  sid?: string;
  email?: string;
  typ?: string;
  iss?: string;
  aud?: string;
  expiresInSeconds?: number;
  secret?: string;
  algorithm?: jwt.Algorithm;
  jti?: string | null;
}

export function signTestAccessToken(options: SignTestTokenOptions = {}): string {
  const payload: Record<string, unknown> = {
    sub: options.sub ?? randomUUID(),
    sid: options.sid ?? randomUUID(),
    email: options.email ?? 'alice@example.com',
    typ: options.typ ?? 'access',
  };

  const signOptions: jwt.SignOptions = {
    algorithm: options.algorithm ?? 'HS256',
    issuer: options.iss ?? config.JWT_ISSUER,
    audience: options.aud ?? config.JWT_AUDIENCE,
    expiresIn: options.expiresInSeconds ?? 900,
  };

  if (options.jti !== null) {
    signOptions.jwtid = options.jti ?? randomUUID();
  }

  return jwt.sign(payload, options.secret ?? config.JWT_SECRET, signOptions);
}

export function signExpiredTestAccessToken(options: SignTestTokenOptions = {}): string {
  return signTestAccessToken({ ...options, expiresInSeconds: -60 });
}

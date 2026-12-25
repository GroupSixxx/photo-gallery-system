import { z } from 'zod';
import { config } from '../config';
import { Errors } from '../utils/errors';

export interface ResolvedDirectoryUser {
  userId: string;
  email: string;
}

export interface UserDirectoryClient {
  lookupByEmail(input: { email: string; requestId?: string }): Promise<ResolvedDirectoryUser>;
}

type FetchLike = typeof fetch;

const lookupEnvelopeSchema = z.object({
  data: z.object({
    userId: z.uuid(),
    email: z.string().min(1).max(254),
  }),
});

export interface AuthServiceClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
  internalServiceToken?: string;
  fetchFn?: FetchLike;
}

/**
 * Internal HTTP client for resolving a recipient email to a userId via Auth
 * Service (the authoritative owner of user emails). Never reads auth_db directly.
 */
export class AuthServiceClient implements UserDirectoryClient {
  private readonly baseUrlOverride: string | undefined;
  private readonly timeoutMsOverride: number | undefined;
  private readonly tokenOverride: string | undefined;
  private readonly fetchFn: FetchLike;

  constructor(options: AuthServiceClientOptions = {}) {
    this.baseUrlOverride = options.baseUrl;
    this.timeoutMsOverride = options.timeoutMs;
    this.tokenOverride = options.internalServiceToken;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async lookupByEmail(input: {
    email: string;
    requestId?: string;
  }): Promise<ResolvedDirectoryUser> {
    const baseUrl = this.baseUrlOverride ?? config.AUTH_SERVICE_URL;
    const timeoutMs = this.timeoutMsOverride ?? config.AUTH_SERVICE_TIMEOUT_MS;
    const token = this.tokenOverride ?? config.INTERNAL_SERVICE_TOKEN;
    const url = new URL('/internal/v1/users/lookup-by-email', baseUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();

    const isAborted = (error: unknown): boolean =>
      (error instanceof Error && error.name === 'AbortError') || controller.signal.aborted;

    try {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(input.requestId ? { 'X-Request-Id': input.requestId } : {}),
          },
          body: JSON.stringify({ email: input.email }),
          signal: controller.signal,
        });
      } catch (error) {
        if (isAborted(error)) {
          throw Errors.serviceUnavailable('Auth Service request timed out.');
        }
        throw Errors.serviceUnavailable('Auth Service is temporarily unavailable.');
      }

      if (response.status === 404) {
        throw Errors.notFound('No user was found with that email address.');
      }
      if (response.status === 400) {
        throw Errors.validation([
          { field: 'recipientEmail', message: 'recipientEmail must be a valid email address.' },
        ]);
      }
      if (!response.ok) {
        throw Errors.serviceUnavailable('Auth Service is temporarily unavailable.');
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw Errors.serviceUnavailable('Auth Service returned an invalid response.');
      }

      const parsed = lookupEnvelopeSchema.safeParse(body);
      if (!parsed.success) {
        throw Errors.serviceUnavailable('Auth Service returned an invalid response.');
      }

      return {
        userId: parsed.data.data.userId.toLowerCase(),
        email: parsed.data.data.email.trim().toLowerCase(),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export const authServiceClient: UserDirectoryClient = new AuthServiceClient();

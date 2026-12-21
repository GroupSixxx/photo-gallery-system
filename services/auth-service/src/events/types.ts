/**
 * Domain events published by the Authentication Service.
 *
 * Event names use the `auth.<entity>.<action>` convention and are also used as
 * RabbitMQ routing keys on the `auth.events` topic exchange. Payloads contain
 * only identifiers and non-sensitive attributes; tokens and password hashes are
 * never published.
 */
export const AUTH_EVENT_TYPES = {
  USER_REGISTERED: 'auth.user.registered',
  EMAIL_VERIFIED: 'auth.user.email_verified',
  PASSWORD_RESET: 'auth.user.password_reset',
  // Reserved for a future admin/account-management flow; no endpoint emits it yet.
  ACCOUNT_STATUS_CHANGED: 'auth.user.account_status_changed',
} as const;

export type AuthEventType = (typeof AUTH_EVENT_TYPES)[keyof typeof AUTH_EVENT_TYPES];

export interface UserRegisteredPayload {
  userId: string;
  email: string;
  registeredAt: string;
}

export interface EmailVerifiedPayload {
  userId: string;
  email: string;
  verifiedAt: string;
}

export interface PasswordResetCompletedPayload {
  userId: string;
  email: string;
  resetAt: string;
}

/** Typed mapping for events that the service is currently allowed to emit. */
export interface AuthEventPayloadMap {
  [AUTH_EVENT_TYPES.USER_REGISTERED]: UserRegisteredPayload;
  [AUTH_EVENT_TYPES.EMAIL_VERIFIED]: EmailVerifiedPayload;
  [AUTH_EVENT_TYPES.PASSWORD_RESET]: PasswordResetCompletedPayload;
}

export type EmittableAuthEventType = keyof AuthEventPayloadMap;

export const EMITTABLE_AUTH_EVENT_TYPES: readonly EmittableAuthEventType[] = [
  AUTH_EVENT_TYPES.USER_REGISTERED,
  AUTH_EVENT_TYPES.EMAIL_VERIFIED,
  AUTH_EVENT_TYPES.PASSWORD_RESET,
];

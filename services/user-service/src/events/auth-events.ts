/**
 * Verified Auth Service event contract definitions.
 *
 * These types mirror the current Auth Service publisher and shared contract so
 * the Part 2 RabbitMQ consumer can validate envelopes/payloads without
 * importing another service's source.
 *
 * The consumer processes only `auth.user.registered` and
 * `auth.user.email_verified`. Other well-formed version-1 Auth events on the
 * `auth.user.#` binding are acknowledged and ignored. The reserved
 * `auth.user.account_status_changed` event is intentionally neither defined
 * for emission nor consumed.
 */

export const AUTH_EVENT_TYPES = {
  USER_REGISTERED: 'auth.user.registered',
  EMAIL_VERIFIED: 'auth.user.email_verified',
} as const;

export type AuthEventType = (typeof AUTH_EVENT_TYPES)[keyof typeof AUTH_EVENT_TYPES];

export interface DomainEventEnvelope<TType extends string, TData> {
  eventId: string;
  eventType: TType;
  occurredAt: string;
  service: string;
  version: number;
  correlationId?: string;
  data: TData;
}

export interface AuthUserRegisteredPayload {
  userId: string;
  email: string;
  registeredAt: string;
}

export interface AuthUserEmailVerifiedPayload {
  userId: string;
  email: string;
  verifiedAt: string;
}

export type AuthUserRegisteredEvent = DomainEventEnvelope<
  typeof AUTH_EVENT_TYPES.USER_REGISTERED,
  AuthUserRegisteredPayload
>;
export type AuthUserEmailVerifiedEvent = DomainEventEnvelope<
  typeof AUTH_EVENT_TYPES.EMAIL_VERIFIED,
  AuthUserEmailVerifiedPayload
>;

import { publishEvent } from '../lib/rabbitmq';
import {
  AUTH_EVENT_TYPES,
  type EmailVerifiedPayload,
  type PasswordResetCompletedPayload,
  type UserRegisteredPayload,
} from './types';

/**
 * Typed wrappers around the generic RabbitMQ publisher.
 * Every function resolves to false instead of throwing when publishing fails,
 * because the database change has already been committed and auth endpoints
 * must not fail solely because the broker is unavailable.
 */

export function publishUserRegistered(user: { id: string; email: string }): Promise<boolean> {
  const payload: UserRegisteredPayload = {
    userId: user.id,
    email: user.email,
    registeredAt: new Date().toISOString(),
  };
  return publishEvent(AUTH_EVENT_TYPES.USER_REGISTERED, payload);
}

export function publishEmailVerified(user: { id: string; email: string }): Promise<boolean> {
  const payload: EmailVerifiedPayload = {
    userId: user.id,
    email: user.email,
    verifiedAt: new Date().toISOString(),
  };
  return publishEvent(AUTH_EVENT_TYPES.EMAIL_VERIFIED, payload);
}

export function publishPasswordReset(user: { id: string; email: string }): Promise<boolean> {
  const payload: PasswordResetCompletedPayload = {
    userId: user.id,
    email: user.email,
    resetAt: new Date().toISOString(),
  };
  return publishEvent(AUTH_EVENT_TYPES.PASSWORD_RESET, payload);
}

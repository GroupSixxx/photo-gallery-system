import {
  AUTH_EVENT_TYPES,
  EMITTABLE_AUTH_EVENT_TYPES,
  type EmittableAuthEventType,
} from './types';
import { PermanentOutboxError } from './outbox-errors';

export const AUTH_EVENT_SERVICE = 'auth-service' as const;
export const AUTH_EVENT_VERSION = 1 as const;

export interface DomainEventEnvelope<T = unknown> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: 'auth-service';
  version: 1;
  data: T;
}

export interface OutboxEnvelopeSource {
  eventId: string;
  eventType: string;
  eventVersion: number;
  occurredAt: Date;
  payload: unknown;
}

export interface SerializedOutboxEvent {
  envelope: DomainEventEnvelope<Record<string, unknown>>;
  routingKey: string;
  body: Buffer;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a non-empty string`,
    );
  }
  return value;
}

function requireIsoTimestamp(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be an ISO timestamp string`,
    );
  }
}

function validatePayload(
  eventType: EmittableAuthEventType,
  payload: Record<string, unknown>,
): void {
  requireString(payload, 'userId');
  requireString(payload, 'email');

  switch (eventType) {
    case AUTH_EVENT_TYPES.USER_REGISTERED:
      requireIsoTimestamp(payload, 'registeredAt');
      break;
    case AUTH_EVENT_TYPES.EMAIL_VERIFIED:
      requireIsoTimestamp(payload, 'verifiedAt');
      break;
    case AUTH_EVENT_TYPES.PASSWORD_RESET:
      requireIsoTimestamp(payload, 'resetAt');
      break;
  }
}

function isEmittableEventType(value: string): value is EmittableAuthEventType {
  return (EMITTABLE_AUTH_EVENT_TYPES as readonly string[]).includes(value);
}

/**
 * Rebuild the exact contract envelope from a persisted outbox row.
 *
 * The event id, timestamp, type, version and payload all come from the row so
 * every publish retry represents the same logical event. Invalid stored rows
 * raise PermanentOutboxError rather than being retried forever.
 */
export function serializeOutboxEvent(source: OutboxEnvelopeSource): SerializedOutboxEvent {
  if (!UUID_PATTERN.test(source.eventId)) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox event id is not a valid UUID');
  }
  if (!isEmittableEventType(source.eventType)) {
    throw new PermanentOutboxError(
      'INVALID_EVENT_TYPE',
      `Unsupported or reserved auth event type: ${source.eventType}`,
    );
  }
  if (source.eventVersion !== AUTH_EVENT_VERSION) {
    throw new PermanentOutboxError(
      'UNSUPPORTED_EVENT_VERSION',
      `Unsupported auth event version: ${source.eventVersion}`,
    );
  }
  if (!(source.occurredAt instanceof Date) || Number.isNaN(source.occurredAt.getTime())) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox occurredAt is not a valid date');
  }
  if (!isRecord(source.payload)) {
    throw new PermanentOutboxError('INVALID_PAYLOAD', 'Event payload must be a JSON object');
  }

  validatePayload(source.eventType, source.payload);

  const envelope: DomainEventEnvelope<Record<string, unknown>> = {
    eventId: source.eventId,
    eventType: source.eventType,
    occurredAt: source.occurredAt.toISOString(),
    service: AUTH_EVENT_SERVICE,
    version: AUTH_EVENT_VERSION,
    data: source.payload,
  };

  let body: Buffer;
  try {
    body = Buffer.from(JSON.stringify(envelope), 'utf8');
  } catch {
    throw new PermanentOutboxError('SERIALIZATION_FAILED', 'Event envelope could not be serialized');
  }

  return {
    envelope,
    routingKey: source.eventType,
    body,
  };
}

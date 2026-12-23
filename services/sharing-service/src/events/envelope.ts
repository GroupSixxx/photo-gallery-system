import {
  EMITTABLE_SHARING_EVENT_TYPES,
  SHARING_EVENT_TYPES,
  type SharingEventType,
} from './types';
import { PermanentOutboxError } from './outbox-errors';

export const SHARING_EVENT_SERVICE = 'sharing-service' as const;
export const SHARING_EVENT_VERSION = 1 as const;

export interface DomainEventEnvelope<T = unknown> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: typeof SHARING_EVENT_SERVICE;
  version: typeof SHARING_EVENT_VERSION;
  correlationId?: string;
  data: T;
}

export interface OutboxEnvelopeSource {
  eventId: string;
  eventType: string;
  eventVersion: number;
  correlationId?: string | null;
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

function requireUuid(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a valid UUID`,
    );
  }
}

function requireNullableUuid(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (value === null) {
    return;
  }
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a valid UUID or null`,
    );
  }
}

function requireResourceType(payload: Record<string, unknown>): void {
  const value = payload.resourceType;
  if (value !== 'ALBUM' && value !== 'MEDIA') {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      'Event payload field "resourceType" must be ALBUM or MEDIA',
    );
  }
}

function requirePermission(payload: Record<string, unknown>): void {
  const value = payload.permission;
  if (value !== 'VIEW' && value !== 'COMMENT' && value !== 'EDIT') {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      'Event payload field "permission" must be VIEW, COMMENT, or EDIT',
    );
  }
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

function requireNullableIsoTimestamp(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (value === null) {
    return;
  }
  requireIsoTimestamp(payload, field);
}

function validatePayload(eventType: SharingEventType, payload: Record<string, unknown>): void {
  if ('shareToken' in payload || 'tokenHash' in payload) {
    throw new PermanentOutboxError(
      'FORBIDDEN_SECRET_FIELD',
      'Sharing event payload must never include token material',
    );
  }

  requireUuid(payload, 'shareId');
  requireResourceType(payload);
  requireUuid(payload, 'resourceId');

  switch (eventType) {
    case SHARING_EVENT_TYPES.CREATED:
      requireUuid(payload, 'ownerId');
      requireNullableUuid(payload, 'recipientUserId');
      requirePermission(payload);
      requireNullableIsoTimestamp(payload, 'expiresAt');
      if (typeof payload.isPublic !== 'boolean') {
        throw new PermanentOutboxError(
          'INVALID_PAYLOAD',
          'Event payload field "isPublic" must be a boolean',
        );
      }
      requireIsoTimestamp(payload, 'createdAt');
      break;
    case SHARING_EVENT_TYPES.UPDATED:
      requirePermission(payload);
      requireNullableIsoTimestamp(payload, 'expiresAt');
      requireIsoTimestamp(payload, 'updatedAt');
      break;
    case SHARING_EVENT_TYPES.REVOKED:
      if (payload.ownerId !== undefined) {
        requireUuid(payload, 'ownerId');
      }
      if (payload.recipientUserId !== undefined) {
        requireNullableUuid(payload, 'recipientUserId');
      }
      requireIsoTimestamp(payload, 'revokedAt');
      break;
  }
}

function isEmittableEventType(value: string): value is SharingEventType {
  return (EMITTABLE_SHARING_EVENT_TYPES as readonly string[]).includes(value);
}

export function serializeOutboxEvent(source: OutboxEnvelopeSource): SerializedOutboxEvent {
  if (!UUID_PATTERN.test(source.eventId)) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox event id is not a valid UUID');
  }
  if (!isEmittableEventType(source.eventType)) {
    throw new PermanentOutboxError(
      'INVALID_EVENT_TYPE',
      `Unsupported sharing event type: ${source.eventType}`,
    );
  }
  if (source.eventVersion !== SHARING_EVENT_VERSION) {
    throw new PermanentOutboxError(
      'UNSUPPORTED_EVENT_VERSION',
      `Unsupported sharing event version: ${source.eventVersion}`,
    );
  }
  if (!(source.occurredAt instanceof Date) || Number.isNaN(source.occurredAt.getTime())) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox occurredAt is not a valid date');
  }
  if (!isRecord(source.payload)) {
    throw new PermanentOutboxError('INVALID_PAYLOAD', 'Event payload must be a JSON object');
  }
  if (
    source.correlationId !== undefined &&
    source.correlationId !== null &&
    (typeof source.correlationId !== 'string' ||
      source.correlationId.length === 0 ||
      source.correlationId.length > 128)
  ) {
    throw new PermanentOutboxError(
      'INVALID_ENVELOPE',
      'Outbox correlationId must be a non-empty string when present',
    );
  }

  validatePayload(source.eventType, source.payload);

  const envelope: DomainEventEnvelope<Record<string, unknown>> = {
    eventId: source.eventId,
    eventType: source.eventType,
    occurredAt: source.occurredAt.toISOString(),
    service: SHARING_EVENT_SERVICE,
    version: SHARING_EVENT_VERSION,
    ...(source.correlationId ? { correlationId: source.correlationId } : {}),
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

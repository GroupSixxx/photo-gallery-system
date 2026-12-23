import {
  COMMENT_EVENT_TYPES,
  EMITTABLE_COMMENT_EVENT_TYPES,
  type CommentEventType,
} from './types';
import { PermanentOutboxError } from './outbox-errors';

export const COMMENT_EVENT_SERVICE = 'comment-service' as const;
export const COMMENT_EVENT_VERSION = 1 as const;

export interface DomainEventEnvelope<T = unknown> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: typeof COMMENT_EVENT_SERVICE;
  version: typeof COMMENT_EVENT_VERSION;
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

function requireString(
  payload: Record<string, unknown>,
  field: string,
  options: { uuid?: boolean } = {},
): void {
  const value = payload[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a non-empty string`,
    );
  }
  if (options.uuid && !UUID_PATTERN.test(value)) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a valid UUID`,
    );
  }
}

function requireTargetType(payload: Record<string, unknown>): void {
  const value = payload.targetType;
  if (value !== 'ALBUM' && value !== 'MEDIA') {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      'Event payload field "targetType" must be ALBUM or MEDIA',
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

function validatePayload(eventType: CommentEventType, payload: Record<string, unknown>): void {
  requireString(payload, 'commentId', { uuid: true });
  requireString(payload, 'authorId', { uuid: true });
  requireTargetType(payload);
  requireString(payload, 'targetId', { uuid: true });

  switch (eventType) {
    case COMMENT_EVENT_TYPES.CREATED:
      if (payload.targetOwnerId !== undefined) {
        requireString(payload, 'targetOwnerId', { uuid: true });
      }
      requireIsoTimestamp(payload, 'createdAt');
      break;
    case COMMENT_EVENT_TYPES.UPDATED:
      requireIsoTimestamp(payload, 'updatedAt');
      break;
    case COMMENT_EVENT_TYPES.DELETED:
      requireIsoTimestamp(payload, 'deletedAt');
      break;
  }
}

function isEmittableEventType(value: string): value is CommentEventType {
  return (EMITTABLE_COMMENT_EVENT_TYPES as readonly string[]).includes(value);
}

export function serializeOutboxEvent(source: OutboxEnvelopeSource): SerializedOutboxEvent {
  if (!UUID_PATTERN.test(source.eventId)) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox event id is not a valid UUID');
  }
  if (!isEmittableEventType(source.eventType)) {
    throw new PermanentOutboxError(
      'INVALID_EVENT_TYPE',
      `Unsupported comment event type: ${source.eventType}`,
    );
  }
  if (source.eventVersion !== COMMENT_EVENT_VERSION) {
    throw new PermanentOutboxError(
      'UNSUPPORTED_EVENT_VERSION',
      `Unsupported comment event version: ${source.eventVersion}`,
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
    service: COMMENT_EVENT_SERVICE,
    version: COMMENT_EVENT_VERSION,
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

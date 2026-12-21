import {
  EMITTABLE_MEDIA_EVENT_TYPES,
  MEDIA_EVENT_TYPES,
  type MediaEventType,
} from './types';
import { PermanentOutboxError } from './outbox-errors';

export const MEDIA_EVENT_SERVICE = 'media-service' as const;
export const MEDIA_EVENT_VERSION = 1 as const;

export interface DomainEventEnvelope<T = unknown> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: typeof MEDIA_EVENT_SERVICE;
  version: typeof MEDIA_EVENT_VERSION;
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

function requireString(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a non-empty string`,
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

function validatePayload(eventType: MediaEventType, payload: Record<string, unknown>): void {
  requireString(payload, 'mediaId');
  requireString(payload, 'ownerId');

  switch (eventType) {
    case MEDIA_EVENT_TYPES.UPLOADED:
      requireString(payload, 'mimeType');
      requireIsoTimestamp(payload, 'uploadedAt');
      break;
    case MEDIA_EVENT_TYPES.DELETED:
      requireIsoTimestamp(payload, 'deletedAt');
      break;
    case MEDIA_EVENT_TYPES.PROCESSING_REQUESTED:
      requireString(payload, 'originalObjectKey');
      requireIsoTimestamp(payload, 'requestedAt');
      break;
    case MEDIA_EVENT_TYPES.PROCESSING_COMPLETED:
      requireString(payload, 'processingRequestId');
      requireIsoTimestamp(payload, 'completedAt');
      break;
    case MEDIA_EVENT_TYPES.PROCESSING_FAILED:
      requireString(payload, 'processingRequestId');
      requireString(payload, 'errorCode');
      requireIsoTimestamp(payload, 'failedAt');
      break;
  }
}

function isEmittableEventType(value: string): value is MediaEventType {
  return (EMITTABLE_MEDIA_EVENT_TYPES as readonly string[]).includes(value);
}

export function serializeOutboxEvent(source: OutboxEnvelopeSource): SerializedOutboxEvent {
  if (!UUID_PATTERN.test(source.eventId)) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox event id is not a valid UUID');
  }
  if (!isEmittableEventType(source.eventType)) {
    throw new PermanentOutboxError(
      'INVALID_EVENT_TYPE',
      `Unsupported media event type: ${source.eventType}`,
    );
  }
  if (source.eventVersion !== MEDIA_EVENT_VERSION) {
    throw new PermanentOutboxError(
      'UNSUPPORTED_EVENT_VERSION',
      `Unsupported media event version: ${source.eventVersion}`,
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
    service: MEDIA_EVENT_SERVICE,
    version: MEDIA_EVENT_VERSION,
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

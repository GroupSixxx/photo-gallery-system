import {
  ALBUM_EVENT_TYPES,
  EMITTABLE_ALBUM_EVENT_TYPES,
  type AlbumEventType,
} from './types';
import { PermanentOutboxError } from './outbox-errors';

export const ALBUM_EVENT_SERVICE = 'album-service' as const;
export const ALBUM_EVENT_VERSION = 1 as const;

export interface DomainEventEnvelope<T = unknown> {
  eventId: string;
  eventType: string;
  occurredAt: string;
  service: typeof ALBUM_EVENT_SERVICE;
  version: typeof ALBUM_EVENT_VERSION;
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
  options: { uuid?: boolean; allowEmpty?: boolean } = {},
): void {
  const value = payload[field];
  if (typeof value !== 'string') {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be a string`,
    );
  }
  if (!options.allowEmpty && value.length === 0) {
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

function requireIsoTimestamp(payload: Record<string, unknown>, field: string): void {
  const value = payload[field];
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be an ISO timestamp string`,
    );
  }
}

function requirePosition(payload: Record<string, unknown>): void {
  const value = payload.position;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      'Event payload field "position" must be a non-negative integer',
    );
  }
}

function requireStringArray(
  payload: Record<string, unknown>,
  field: string,
  options: { uuid?: boolean; allowEmpty?: boolean } = {},
): void {
  const value = payload[field];
  if (!Array.isArray(value)) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must be an array`,
    );
  }
  if (!options.allowEmpty && value.length === 0) {
    throw new PermanentOutboxError(
      'INVALID_PAYLOAD',
      `Event payload field "${field}" must not be empty`,
    );
  }
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.length === 0) {
      throw new PermanentOutboxError(
        'INVALID_PAYLOAD',
        `Event payload field "${field}" must contain non-empty strings`,
      );
    }
    if (options.uuid && !UUID_PATTERN.test(entry)) {
      throw new PermanentOutboxError(
        'INVALID_PAYLOAD',
        `Event payload field "${field}" must contain valid UUIDs`,
      );
    }
  }
}

function validatePayload(eventType: AlbumEventType, payload: Record<string, unknown>): void {
  requireString(payload, 'albumId', { uuid: true });
  requireString(payload, 'ownerId', { uuid: true });

  switch (eventType) {
    case ALBUM_EVENT_TYPES.CREATED:
      requireString(payload, 'title');
      requireIsoTimestamp(payload, 'createdAt');
      break;
    case ALBUM_EVENT_TYPES.UPDATED:
      requireStringArray(payload, 'changedFields');
      requireIsoTimestamp(payload, 'updatedAt');
      break;
    case ALBUM_EVENT_TYPES.DELETED:
      requireIsoTimestamp(payload, 'deletedAt');
      break;
    case ALBUM_EVENT_TYPES.MEDIA_ADDED:
      requireString(payload, 'mediaId', { uuid: true });
      requirePosition(payload);
      requireIsoTimestamp(payload, 'addedAt');
      break;
    case ALBUM_EVENT_TYPES.MEDIA_REMOVED:
      requireString(payload, 'mediaId', { uuid: true });
      requireIsoTimestamp(payload, 'removedAt');
      break;
    case ALBUM_EVENT_TYPES.MEDIA_REORDERED:
      requireStringArray(payload, 'orderedMediaIds', { uuid: true, allowEmpty: true });
      requireIsoTimestamp(payload, 'reorderedAt');
      break;
  }
}

function isEmittableEventType(value: string): value is AlbumEventType {
  return (EMITTABLE_ALBUM_EVENT_TYPES as readonly string[]).includes(value);
}

export function serializeOutboxEvent(source: OutboxEnvelopeSource): SerializedOutboxEvent {
  if (!UUID_PATTERN.test(source.eventId)) {
    throw new PermanentOutboxError('INVALID_ENVELOPE', 'Outbox event id is not a valid UUID');
  }
  if (!isEmittableEventType(source.eventType)) {
    throw new PermanentOutboxError(
      'INVALID_EVENT_TYPE',
      `Unsupported album event type: ${source.eventType}`,
    );
  }
  if (source.eventVersion !== ALBUM_EVENT_VERSION) {
    throw new PermanentOutboxError(
      'UNSUPPORTED_EVENT_VERSION',
      `Unsupported album event version: ${source.eventVersion}`,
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
    service: ALBUM_EVENT_SERVICE,
    version: ALBUM_EVENT_VERSION,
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

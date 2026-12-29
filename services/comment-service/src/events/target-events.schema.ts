import { z } from 'zod';
import type { CommentTargetType } from './types';

export const ALBUM_EVENT_SERVICE = 'album-service' as const;
export const MEDIA_EVENT_SERVICE = 'media-service' as const;
export const TARGET_EVENT_VERSION = 1 as const;
export const ALBUM_DELETED_EVENT = 'album.deleted' as const;
export const MEDIA_DELETED_EVENT = 'media.deleted' as const;

const baseEnvelopeFields = {
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  version: z.literal(TARGET_EVENT_VERSION),
  correlationId: z.string().min(1).max(128).optional(),
  eventType: z.string().min(1).max(128),
  data: z.record(z.string(), z.unknown()),
};

export const albumEnvelopeSchema = z.object({
  ...baseEnvelopeFields,
  service: z.literal(ALBUM_EVENT_SERVICE),
});

export const mediaEnvelopeSchema = z.object({
  ...baseEnvelopeFields,
  service: z.literal(MEDIA_EVENT_SERVICE),
});

export const albumDeletedEventSchema = z.object({
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.literal(ALBUM_EVENT_SERVICE),
  version: z.literal(TARGET_EVENT_VERSION),
  correlationId: z.string().min(1).max(128).optional(),
  eventType: z.literal(ALBUM_DELETED_EVENT),
  data: z.object({
    albumId: z.uuid(),
    ownerId: z.uuid(),
    deletedAt: z.iso.datetime({ offset: true }),
  }),
});

export const mediaDeletedEventSchema = z.object({
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.literal(MEDIA_EVENT_SERVICE),
  version: z.literal(TARGET_EVENT_VERSION),
  correlationId: z.string().min(1).max(128).optional(),
  eventType: z.literal(MEDIA_DELETED_EVENT),
  data: z.object({
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    deletedAt: z.iso.datetime({ offset: true }),
  }),
});

export type AlbumDeletedEvent = z.infer<typeof albumDeletedEventSchema>;
export type MediaDeletedEvent = z.infer<typeof mediaDeletedEventSchema>;

export interface NormalizedTargetDeletedEvent {
  eventId: string;
  eventType: typeof ALBUM_DELETED_EVENT | typeof MEDIA_DELETED_EVENT;
  eventVersion: typeof TARGET_EVENT_VERSION;
  targetType: CommentTargetType;
  targetId: string;
  deletedAt: Date;
}

export type ParsedTargetEventMessage =
  | { kind: 'supported'; event: NormalizedTargetDeletedEvent }
  | { kind: 'ignored'; eventId: string; eventType: string }
  | { kind: 'invalid'; reasonCode: 'INVALID_JSON' | 'INVALID_EVENT' };

/**
 * Parse and classify one raw AMQP message body for the expected target domain
 * (`ALBUM` for `album.events`, `MEDIA` for `media.events`).
 *
 * - Malformed JSON -> invalid (`INVALID_JSON`)
 * - Malformed envelope, wrong producer service, unsupported version, or
 *   malformed `*.deleted` payload -> invalid (`INVALID_EVENT`)
 * - Well-formed version-1 event from that producer with another event type
 *   (e.g. `album.created`, `media.uploaded`) -> ignored (acknowledge safely)
 */
export function parseTargetEventMessage(
  rawBody: Buffer,
  expectedTargetType: CommentTargetType,
): ParsedTargetEventMessage {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { kind: 'invalid', reasonCode: 'INVALID_JSON' };
  }

  if (expectedTargetType === 'ALBUM') {
    const envelope = albumEnvelopeSchema.safeParse(parsedJson);
    if (!envelope.success) {
      return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
    }
    if (envelope.data.eventType !== ALBUM_DELETED_EVENT) {
      return {
        kind: 'ignored',
        eventId: envelope.data.eventId,
        eventType: envelope.data.eventType,
      };
    }
    const parsed = albumDeletedEventSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
    }
    return {
      kind: 'supported',
      event: {
        eventId: parsed.data.eventId,
        eventType: parsed.data.eventType,
        eventVersion: parsed.data.version,
        targetType: 'ALBUM',
        targetId: parsed.data.data.albumId,
        deletedAt: new Date(parsed.data.data.deletedAt),
      },
    };
  }

  const envelope = mediaEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
  }
  if (envelope.data.eventType !== MEDIA_DELETED_EVENT) {
    return {
      kind: 'ignored',
      eventId: envelope.data.eventId,
      eventType: envelope.data.eventType,
    };
  }
  const parsed = mediaDeletedEventSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
  }
  return {
    kind: 'supported',
    event: {
      eventId: parsed.data.eventId,
      eventType: parsed.data.eventType,
      eventVersion: parsed.data.version,
      targetType: 'MEDIA',
      targetId: parsed.data.data.mediaId,
      deletedAt: new Date(parsed.data.data.deletedAt),
    },
  };
}

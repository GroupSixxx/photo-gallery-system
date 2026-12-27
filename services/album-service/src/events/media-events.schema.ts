import { z } from 'zod';

export const MEDIA_EVENT_SERVICE = 'media-service' as const;
export const MEDIA_EVENT_VERSION = 1 as const;
export const MEDIA_DELETED_EVENT = 'media.deleted' as const;

const envelopeFields = {
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.literal(MEDIA_EVENT_SERVICE),
  version: z.literal(MEDIA_EVENT_VERSION),
  correlationId: z.string().min(1).max(128).optional(),
};

/**
 * Common version-1 Media envelope. Used before deciding whether the event type
 * is supported so malformed envelopes are never silently acknowledged.
 */
export const mediaEnvelopeSchema = z.object({
  ...envelopeFields,
  eventType: z.string().min(1).max(128),
  data: z.record(z.string(), z.unknown()),
});

export const mediaDeletedEventSchema = z.object({
  ...envelopeFields,
  eventType: z.literal(MEDIA_DELETED_EVENT),
  data: z.object({
    mediaId: z.uuid(),
    ownerId: z.uuid(),
    deletedAt: z.iso.datetime({ offset: true }),
  }),
});

export type MediaDeletedEvent = z.infer<typeof mediaDeletedEventSchema>;

export type ParsedMediaEventMessage =
  | { kind: 'supported'; event: MediaDeletedEvent }
  | { kind: 'ignored'; eventId: string; eventType: string }
  | { kind: 'invalid'; reasonCode: 'INVALID_JSON' | 'INVALID_EVENT' };

/**
 * Parse and classify one raw AMQP message body.
 *
 * - malformed JSON -> invalid (`INVALID_JSON`)
 * - malformed envelope, wrong service, unsupported version, or a malformed
 *   `media.deleted` event -> invalid (`INVALID_EVENT`)
 * - well-formed version-1 event with any other supported Media event type ->
 *   ignored (acknowledge without side effects)
 */
export function parseMediaEventMessage(rawBody: Buffer): ParsedMediaEventMessage {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { kind: 'invalid', reasonCode: 'INVALID_JSON' };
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

  const parsedEvent = mediaDeletedEventSchema.safeParse(parsedJson);
  if (!parsedEvent.success) {
    return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
  }

  return { kind: 'supported', event: parsedEvent.data };
}

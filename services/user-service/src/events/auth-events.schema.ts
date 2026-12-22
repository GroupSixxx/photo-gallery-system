import { z } from 'zod';
import { AUTH_EVENT_TYPES } from './auth-events';

export const AUTH_EVENT_SERVICE = 'auth-service' as const;
export const AUTH_EVENT_VERSION = 1 as const;

export const SUPPORTED_AUTH_EVENT_TYPES = [
  AUTH_EVENT_TYPES.USER_REGISTERED,
  AUTH_EVENT_TYPES.EMAIL_VERIFIED,
] as const;

const envelopeFields = {
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  service: z.literal(AUTH_EVENT_SERVICE),
  version: z.literal(AUTH_EVENT_VERSION),
  correlationId: z.string().min(1).max(128).optional(),
};

/**
 * Common version-1 Auth envelope. Used before deciding whether an event type
 * on the `auth.user.#` binding is supported, so malformed envelopes can never
 * be silently acknowledged as "unsupported".
 */
export const authEnvelopeSchema = z.object({
  ...envelopeFields,
  eventType: z.string().min(1).max(128),
  data: z.record(z.string(), z.unknown()),
});

const registeredPayloadSchema = z.object({
  userId: z.uuid(),
  email: z.string().min(1).max(254),
  registeredAt: z.iso.datetime({ offset: true }),
});

const emailVerifiedPayloadSchema = z.object({
  userId: z.uuid(),
  email: z.string().min(1).max(254),
  verifiedAt: z.iso.datetime({ offset: true }),
});

export const authUserRegisteredEventSchema = z.object({
  ...envelopeFields,
  eventType: z.literal(AUTH_EVENT_TYPES.USER_REGISTERED),
  data: registeredPayloadSchema,
});

export const authUserEmailVerifiedEventSchema = z.object({
  ...envelopeFields,
  eventType: z.literal(AUTH_EVENT_TYPES.EMAIL_VERIFIED),
  data: emailVerifiedPayloadSchema,
});

/**
 * Zod objects are non-strict by default, so additive version-1 envelope and
 * payload fields are accepted and stripped. `correlationId` remains optional
 * because current Auth Service envelopes omit it.
 */
export const supportedAuthEventSchema = z.discriminatedUnion('eventType', [
  authUserRegisteredEventSchema,
  authUserEmailVerifiedEventSchema,
]);

export type SupportedAuthEvent = z.infer<typeof supportedAuthEventSchema>;
export type AuthUserRegisteredEvent = z.infer<typeof authUserRegisteredEventSchema>;
export type AuthUserEmailVerifiedEvent = z.infer<typeof authUserEmailVerifiedEventSchema>;

export type ParsedAuthEventMessage =
  | { kind: 'supported'; event: SupportedAuthEvent }
  | { kind: 'ignored'; eventId: string; eventType: string }
  | { kind: 'invalid'; reasonCode: 'INVALID_JSON' | 'INVALID_EVENT' };

/**
 * Parse and classify one raw AMQP message body.
 *
 * - malformed JSON -> invalid (`INVALID_JSON`)
 * - malformed common envelope, wrong service, unsupported version, or a
 *   malformed recognized event -> invalid (`INVALID_EVENT`)
 * - well-formed, supported version-1 event with an unsupported Auth event
 *   type -> ignored (acknowledge without side effects)
 */
export function parseAuthEventMessage(rawBody: Buffer): ParsedAuthEventMessage {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { kind: 'invalid', reasonCode: 'INVALID_JSON' };
  }

  const envelope = authEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) {
    return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
  }

  const supported = (SUPPORTED_AUTH_EVENT_TYPES as readonly string[]).includes(
    envelope.data.eventType,
  );
  if (!supported) {
    return {
      kind: 'ignored',
      eventId: envelope.data.eventId,
      eventType: envelope.data.eventType,
    };
  }

  const parsedEvent = supportedAuthEventSchema.safeParse(parsedJson);
  if (!parsedEvent.success) {
    return { kind: 'invalid', reasonCode: 'INVALID_EVENT' };
  }

  return { kind: 'supported', event: parsedEvent.data };
}

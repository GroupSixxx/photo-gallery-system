import { describe, expect, it } from 'vitest';
import { parseMediaEventMessage } from '../../src/events/media-events.schema';
import {
  eventBody,
  makeMediaEvent,
  TEST_MEDIA_EVENT_MEDIA_ID,
  TEST_MEDIA_EVENT_OWNER_ID,
} from '../helpers/media-events';

describe('Media event parsing', () => {
  it('recognizes a valid media.deleted v1 event', () => {
    const event = makeMediaEvent({ correlationId: 'req-1' });
    const result = parseMediaEventMessage(eventBody(event));

    expect(result.kind).toBe('supported');
    if (result.kind === 'supported') {
      expect(result.event).toMatchObject({
        eventId: event.eventId,
        eventType: 'media.deleted',
        service: 'media-service',
        version: 1,
        data: {
          mediaId: TEST_MEDIA_EVENT_MEDIA_ID,
          ownerId: TEST_MEDIA_EVENT_OWNER_ID,
          deletedAt: '2026-12-21T13:10:00.000Z',
        },
      });
    }
  });

  it('ignores valid unsupported v1 media events', () => {
    const event = makeMediaEvent({
      eventType: 'media.uploaded',
      data: { mediaId: TEST_MEDIA_EVENT_MEDIA_ID, ownerId: TEST_MEDIA_EVENT_OWNER_ID },
    });
    expect(parseMediaEventMessage(eventBody(event))).toEqual({
      kind: 'ignored',
      eventId: event.eventId,
      eventType: 'media.uploaded',
    });
  });

  it('classifies malformed JSON as INVALID_JSON', () => {
    expect(parseMediaEventMessage(Buffer.from('{bad json', 'utf8'))).toEqual({
      kind: 'invalid',
      reasonCode: 'INVALID_JSON',
    });
  });

  it('classifies malformed envelopes, wrong service/version and malformed media.deleted as INVALID_EVENT', () => {
    const invalidCases: Buffer[] = [
      eventBody(makeMediaEvent({ service: 'album-service' })),
      eventBody(makeMediaEvent({ version: 2 })),
      eventBody(makeMediaEvent({ version: '1' as unknown as number })),
      eventBody(makeMediaEvent({ eventId: 'not-a-uuid' })),
      eventBody(makeMediaEvent({ occurredAt: 'not-a-date' })),
      eventBody({ ...makeMediaEvent(), correlationId: '' }),
      eventBody(makeMediaEvent({ data: { mediaId: TEST_MEDIA_EVENT_MEDIA_ID } })),
      eventBody(
        makeMediaEvent({
          data: {
            mediaId: 'not-a-uuid',
            ownerId: TEST_MEDIA_EVENT_OWNER_ID,
            deletedAt: '2026-12-21T13:10:00.000Z',
          },
        }),
      ),
      eventBody(
        makeMediaEvent({
          data: {
            mediaId: TEST_MEDIA_EVENT_MEDIA_ID,
            ownerId: TEST_MEDIA_EVENT_OWNER_ID,
            deletedAt: 'bad-date',
          },
        }),
      ),
      eventBody(makeMediaEvent({ data: 'not-an-object' as unknown as Record<string, unknown> })),
      eventBody({ ...makeMediaEvent(), eventType: '' }),
      eventBody({ ...makeMediaEvent(), data: null }),
      Buffer.from('[]', 'utf8'),
    ];

    for (const body of invalidCases) {
      expect(parseMediaEventMessage(body)).toEqual({
        kind: 'invalid',
        reasonCode: 'INVALID_EVENT',
      });
    }
  });
});

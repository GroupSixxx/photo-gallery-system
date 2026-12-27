import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseTargetEventMessage } from '../../src/events/target-events.schema';
import {
  buildAlbumDeletedEventBuffer,
  buildMediaDeletedEventBuffer,
  buildOtherTargetEventBuffer,
} from '../helpers/target-events';

describe('parseTargetEventMessage', () => {
  it('parses valid album.deleted and media.deleted events', () => {
    const albumId = randomUUID();
    const albumParsed = parseTargetEventMessage(
      buildAlbumDeletedEventBuffer({ albumId }),
      'ALBUM',
    );
    expect(albumParsed.kind).toBe('supported');
    if (albumParsed.kind === 'supported') {
      expect(albumParsed.event.targetType).toBe('ALBUM');
      expect(albumParsed.event.targetId).toBe(albumId);
    }

    const mediaId = randomUUID();
    const mediaParsed = parseTargetEventMessage(
      buildMediaDeletedEventBuffer({ mediaId }),
      'MEDIA',
    );
    expect(mediaParsed.kind).toBe('supported');
    if (mediaParsed.kind === 'supported') {
      expect(mediaParsed.event.targetType).toBe('MEDIA');
      expect(mediaParsed.event.targetId).toBe(mediaId);
    }
  });

  it('ignores well-formed non-deletion events from the same producer service', () => {
    expect(
      parseTargetEventMessage(buildOtherTargetEventBuffer('ALBUM', 'album.created'), 'ALBUM').kind,
    ).toBe('ignored');
    expect(
      parseTargetEventMessage(buildOtherTargetEventBuffer('MEDIA', 'media.uploaded'), 'MEDIA').kind,
    ).toBe('ignored');
  });

  it('rejects malformed JSON, wrong service, unsupported version, and bad payloads', () => {
    expect(parseTargetEventMessage(Buffer.from('{not-json', 'utf8'), 'ALBUM')).toEqual({
      kind: 'invalid',
      reasonCode: 'INVALID_JSON',
    });

    expect(parseTargetEventMessage(buildAlbumDeletedEventBuffer(), 'MEDIA')).toEqual({
      kind: 'invalid',
      reasonCode: 'INVALID_EVENT',
    });

    const badPayload = Buffer.from(
      JSON.stringify({
        eventId: randomUUID(),
        eventType: 'media.deleted',
        occurredAt: new Date().toISOString(),
        service: 'media-service',
        version: 2,
        data: {},
      }),
      'utf8',
    );
    expect(parseTargetEventMessage(badPayload, 'MEDIA')).toEqual({
      kind: 'invalid',
      reasonCode: 'INVALID_EVENT',
    });
  });
});

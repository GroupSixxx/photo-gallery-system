import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseTargetEventMessage } from '../../src/events/target-events.schema';
import {
  buildAlbumDeletedEventBuffer,
  buildMediaDeletedEventBuffer,
  buildOtherTargetEventBuffer,
} from '../helpers/target-events';

describe('Target deletion event schema parser', () => {
  it('parses album.deleted and media.deleted and normalizes UUIDs to lowercase', () => {
    const albumId = randomUUID().toUpperCase();
    const mediaId = randomUUID().toUpperCase();
    const eventId = randomUUID().toUpperCase();

    const albumParsed = parseTargetEventMessage(
      buildAlbumDeletedEventBuffer({ eventId, albumId }),
      'ALBUM',
    );
    expect(albumParsed.kind).toBe('supported');
    if (albumParsed.kind === 'supported') {
      expect(albumParsed.event.eventId).toBe(eventId.toLowerCase());
      expect(albumParsed.event.resourceType).toBe('ALBUM');
      expect(albumParsed.event.resourceId).toBe(albumId.toLowerCase());
    }

    const mediaParsed = parseTargetEventMessage(
      buildMediaDeletedEventBuffer({ eventId, mediaId }),
      'MEDIA',
    );
    expect(mediaParsed.kind).toBe('supported');
    if (mediaParsed.kind === 'supported') {
      expect(mediaParsed.event.resourceType).toBe('MEDIA');
      expect(mediaParsed.event.resourceId).toBe(mediaId.toLowerCase());
    }
  });

  it('ignores valid non-deletion events from the same service', () => {
    const ignored = parseTargetEventMessage(
      buildOtherTargetEventBuffer('ALBUM', 'album.created'),
      'ALBUM',
    );
    expect(ignored.kind).toBe('ignored');
  });

  it('marks invalid JSON or invalid envelope/payload as invalid', () => {
    expect(
      parseTargetEventMessage(Buffer.from('not-json', 'utf8'), 'ALBUM'),
    ).toEqual({ kind: 'invalid', reasonCode: 'INVALID_JSON' });

    expect(
      parseTargetEventMessage(buildMediaDeletedEventBuffer(), 'ALBUM'),
    ).toEqual({ kind: 'invalid', reasonCode: 'INVALID_EVENT' });

    expect(
      parseTargetEventMessage(Buffer.from(JSON.stringify({ bad: true }), 'utf8'), 'MEDIA'),
    ).toEqual({ kind: 'invalid', reasonCode: 'INVALID_EVENT' });
  });
});

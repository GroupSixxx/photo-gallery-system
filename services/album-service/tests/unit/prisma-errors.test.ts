import { describe, expect, it } from 'vitest';
import {
  isAlbumMediaDuplicateViolation,
  isProcessedMediaEventDuplicateViolation,
  isUniqueConstraintViolation,
} from '../../src/utils/prisma-errors';

function p2002(meta: Record<string, unknown>): Error & { code: string; meta: Record<string, unknown> } {
  return Object.assign(new Error('Unique constraint failed'), { code: 'P2002', meta });
}

describe('Prisma P2002 classification', () => {
  it('recognizes only the processed_media_events event_id duplicate', () => {
    expect(isUniqueConstraintViolation(p2002({}))).toBe(true);
    expect(isUniqueConstraintViolation(new Error('other'))).toBe(false);

    for (const target of [['event_id'], ['eventId'], ['processed_media_events_pkey']]) {
      expect(
        isProcessedMediaEventDuplicateViolation(
          p2002({ modelName: 'ProcessedMediaEvent', target }),
        ),
      ).toBe(true);
    }

    expect(
      isProcessedMediaEventDuplicateViolation(
        p2002({ modelName: 'ProcessedMediaEvent', target: ['media_id'] }),
      ),
    ).toBe(false);
    expect(
      isProcessedMediaEventDuplicateViolation(p2002({ modelName: 'OtherModel', target: ['event_id'] })),
    ).toBe(false);
    expect(isProcessedMediaEventDuplicateViolation(p2002({ target: ['event_id'] }))).toBe(false);
    expect(isProcessedMediaEventDuplicateViolation(p2002({}))).toBe(false);
    expect(
      isProcessedMediaEventDuplicateViolation(
        Object.assign(new Error('other'), { code: 'P2003', meta: { modelName: 'ProcessedMediaEvent' } }),
      ),
    ).toBe(false);
  });

  it('recognizes only the album_media composite primary key duplicate, never position conflicts', () => {
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['album_media_pkey'] }),
      ),
    ).toBe(true);
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['album_id', 'media_id'] }),
      ),
    ).toBe(true);
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['albumId', 'mediaId'] }),
      ),
    ).toBe(true);
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: 'album_media_pkey' }),
      ),
    ).toBe(true);

    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['album_id', 'position'] }),
      ),
    ).toBe(false);
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['uq_album_media_album_position'] }),
      ),
    ).toBe(false);
    expect(
      isAlbumMediaDuplicateViolation(
        p2002({ modelName: 'AlbumMedia', target: ['album_media_album_id_position_key'] }),
      ),
    ).toBe(false);
    expect(
      isAlbumMediaDuplicateViolation(p2002({ modelName: 'Album', target: ['album_media_pkey'] })),
    ).toBe(false);
    expect(isAlbumMediaDuplicateViolation(p2002({ target: ['album_media_pkey'] }))).toBe(false);
    expect(isAlbumMediaDuplicateViolation(new Error('not prisma'))).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  addAlbumMediaBodySchema,
  albumIdParamsSchema,
  albumMediaParamsSchema,
  createAlbumBodySchema,
  listAlbumMediaQuerySchema,
  listAlbumsQuerySchema,
  reorderAlbumMediaBodySchema,
  updateAlbumBodySchema,
} from '../../src/validators/album.validators';

const UUID_A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const UUID_B = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';

describe('Album request validation schemas', () => {
  it('accepts strict create bodies and trims title/description', () => {
    const parsed = createAlbumBodySchema.parse({
      title: '  Summer Trip  ',
      description: '  Photos from the coast  ',
    });
    expect(parsed).toEqual({ title: 'Summer Trip', description: 'Photos from the coast' });

    expect(createAlbumBodySchema.parse({ title: 'Trip' })).toEqual({ title: 'Trip' });
    expect(createAlbumBodySchema.parse({ title: 'Trip', description: null })).toEqual({
      title: 'Trip',
      description: null,
    });
  });

  it('rejects title missing/blank/too long, description too long, and unknown keys', () => {
    expect(createAlbumBodySchema.safeParse({}).success).toBe(false);
    expect(createAlbumBodySchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(createAlbumBodySchema.safeParse({ title: 'x'.repeat(121) }).success).toBe(false);
    expect(
      createAlbumBodySchema.safeParse({ title: 'Trip', description: 'x'.repeat(2001) }).success,
    ).toBe(false);
    expect(
      createAlbumBodySchema.safeParse({ title: 'Trip', ownerId: UUID_A }).success,
    ).toBe(false);
    expect(createAlbumBodySchema.safeParse({ title: 42 }).success).toBe(false);
  });

  it('requires at least one field in PATCH bodies and rejects unknown keys', () => {
    expect(updateAlbumBodySchema.safeParse({}).success).toBe(false);
    expect(updateAlbumBodySchema.safeParse({ title: 'New' }).success).toBe(true);
    expect(updateAlbumBodySchema.safeParse({ description: null }).success).toBe(true);
    expect(updateAlbumBodySchema.safeParse({ ownerId: UUID_A }).success).toBe(false);
    expect(updateAlbumBodySchema.safeParse({ title: null }).success).toBe(false);
  });

  it('validates album/media path parameters as UUIDs and rejects extra params', () => {
    expect(albumIdParamsSchema.parse({ albumId: UUID_A })).toEqual({ albumId: UUID_A });
    expect(albumIdParamsSchema.safeParse({ albumId: 'not-a-uuid' }).success).toBe(false);
    expect(albumIdParamsSchema.safeParse({ albumId: UUID_A, extra: 'x' }).success).toBe(false);

    expect(albumMediaParamsSchema.safeParse({ albumId: UUID_A, mediaId: UUID_B }).success).toBe(
      true,
    );
    expect(albumMediaParamsSchema.safeParse({ albumId: UUID_A, mediaId: 'bad' }).success).toBe(
      false,
    );
  });

  it('coerces and bounds list pagination and sorting', () => {
    expect(listAlbumsQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    expect(
      listAlbumsQuerySchema.parse({
        page: '2',
        pageSize: '100',
        sortBy: 'title',
        sortOrder: 'asc',
      }),
    ).toEqual({ page: 2, pageSize: 100, sortBy: 'title', sortOrder: 'asc' });

    expect(listAlbumsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ page: '1.5' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ pageSize: 'abc' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ sortBy: 'ownerId' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ sortOrder: 'random' }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ ownerId: UUID_A }).success).toBe(false);
    expect(listAlbumsQuerySchema.safeParse({ page: ['1', '2'] }).success).toBe(false);

    expect(listAlbumMediaQuerySchema.parse({ page: '3' })).toEqual({ page: 3, pageSize: 20 });
    expect(listAlbumMediaQuerySchema.safeParse({ sortBy: 'title' }).success).toBe(false);
  });

  it('validates membership add and ordering bodies strictly', () => {
    expect(addAlbumMediaBodySchema.parse({ mediaId: UUID_B })).toEqual({ mediaId: UUID_B });
    expect(addAlbumMediaBodySchema.safeParse({ mediaId: 'bad' }).success).toBe(false);
    expect(
      addAlbumMediaBodySchema.safeParse({ mediaId: UUID_B, position: 0 }).success,
    ).toBe(false);

    expect(reorderAlbumMediaBodySchema.parse({ orderedMediaIds: [] })).toEqual({
      orderedMediaIds: [],
    });
    expect(
      reorderAlbumMediaBodySchema.parse({ orderedMediaIds: [UUID_B, UUID_A] }),
    ).toEqual({ orderedMediaIds: [UUID_B, UUID_A] });
    expect(
      reorderAlbumMediaBodySchema.safeParse({ orderedMediaIds: [UUID_B, UUID_B] }).success,
    ).toBe(false);
    expect(
      reorderAlbumMediaBodySchema.safeParse({ orderedMediaIds: ['bad'] }).success,
    ).toBe(false);
    expect(
      reorderAlbumMediaBodySchema.safeParse({ orderedMediaIds: 'x' }).success,
    ).toBe(false);
  });
});

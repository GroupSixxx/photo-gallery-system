import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  commentIdParamsSchema,
  createCommentBodySchema,
  listCommentsQuerySchema,
  updateCommentBodySchema,
} from '../../src/validators/comment.validators';

describe('Comment validators', () => {
  it('accepts valid create comment payloads and trims whitespace', () => {
    const targetId = randomUUID();
    const parentId = randomUUID();
    const parsed = createCommentBodySchema.parse({
      targetType: 'MEDIA',
      targetId,
      parentId,
      content: '   Great photo!   ',
    });

    expect(parsed).toEqual({
      targetType: 'MEDIA',
      targetId,
      parentId,
      content: 'Great photo!',
    });
  });

  it('rejects empty content, oversized content, invalid targetType, and unknown fields', () => {
    const targetId = randomUUID();
    expect(
      createCommentBodySchema.safeParse({
        targetType: 'ALBUM',
        targetId,
        content: '   ',
      }).success,
    ).toBe(false);

    expect(
      createCommentBodySchema.safeParse({
        targetType: 'ALBUM',
        targetId,
        content: 'x'.repeat(2001),
      }).success,
    ).toBe(false);

    expect(
      createCommentBodySchema.safeParse({
        targetType: 'USER',
        targetId,
        content: 'hi',
      }).success,
    ).toBe(false);

    expect(
      createCommentBodySchema.safeParse({
        targetType: 'ALBUM',
        targetId,
        content: 'hi',
        authorId: randomUUID(),
      }).success,
    ).toBe(false);
  });

  it('validates updateCommentBodySchema strictly', () => {
    expect(updateCommentBodySchema.parse({ content: ' Updated text ' })).toEqual({
      content: 'Updated text',
    });
    expect(updateCommentBodySchema.safeParse({ content: '' }).success).toBe(false);
    expect(
      updateCommentBodySchema.safeParse({ content: 'ok', extra: true }).success,
    ).toBe(false);
  });

  it('validates commentIdParamsSchema and listCommentsQuerySchema', () => {
    const id = randomUUID();
    expect(commentIdParamsSchema.parse({ commentId: id }).commentId).toBe(id);
    expect(commentIdParamsSchema.safeParse({ commentId: 'bad' }).success).toBe(false);

    expect(
      listCommentsQuerySchema.parse({ targetType: 'ALBUM', targetId: id }),
    ).toEqual({
      targetType: 'ALBUM',
      targetId: id,
      topLevelOnly: false,
      page: 1,
      pageSize: 20,
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });

    expect(
      listCommentsQuerySchema.safeParse({
        targetType: 'ALBUM',
        targetId: id,
        topLevelOnly: 'true',
        parentId: randomUUID(),
      }).success,
    ).toBe(false);

    expect(
      listCommentsQuerySchema.safeParse({
        targetType: 'ALBUM',
        targetId: id,
        sortBy: 'content',
      }).success,
    ).toBe(false);
  });
});

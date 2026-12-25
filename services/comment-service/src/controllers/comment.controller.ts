import type { NextFunction, Request, Response } from 'express';
import { getBearerToken } from '../middleware/authenticate';
import { commentService } from '../services/comment.service';
import { Errors } from '../utils/errors';
import type {
  CommentIdParams,
  CreateCommentBody,
  ListCommentsQuery,
  UpdateCommentBody,
} from '../validators/comment.validators';

function requireCallerId(req: Request): string {
  const userId = req.auth?.sub;
  if (!userId) {
    throw Errors.unauthenticated();
  }
  return userId;
}

function extractShareToken(req: Request): string | undefined {
  const header = req.headers['x-share-token'];
  return typeof header === 'string' && header.trim().length > 0 ? header.trim() : undefined;
}

function extractShareAlbumId(req: Request): string | undefined {
  const header = req.headers['x-share-album-id'];
  if (typeof header !== 'string') return undefined;
  const candidate = header.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)
    ? candidate.toLowerCase()
    : undefined;
}

/** HTTP adapters for comment endpoints; all domain logic stays in CommentService. */
export const commentController = {
  async createComment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const authorId = requireCallerId(req);
      const bearerToken = getBearerToken(req);
      const body = req.body as CreateCommentBody;
      const comment = await commentService.createComment({
        authorId,
        bearerToken,
        shareToken: extractShareToken(req),
        shareAlbumId: extractShareAlbumId(req),
        targetType: body.targetType,
        targetId: body.targetId,
        parentId: body.parentId ?? null,
        content: body.content,
        context: { correlationId: req.requestId },
      });
      res.status(201).json({ data: comment });
    } catch (error) {
      next(error);
    }
  },

  async listComments(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      requireCallerId(req);
      const bearerToken = getBearerToken(req);
      const query = req.validatedQuery as ListCommentsQuery;
      const result = await commentService.listComments({
        bearerToken,
        shareToken: extractShareToken(req),
        shareAlbumId: extractShareAlbumId(req),
        targetType: query.targetType,
        targetId: query.targetId,
        parentId: query.parentId,
        topLevelOnly: query.topLevelOnly,
        page: query.page,
        pageSize: query.pageSize,
        sortBy: query.sortBy,
        sortOrder: query.sortOrder,
        requestId: req.requestId,
      });
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },

  async getComment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      requireCallerId(req);
      const bearerToken = getBearerToken(req);
      const { commentId } = req.params as unknown as CommentIdParams;
      const comment = await commentService.getComment({
        commentId,
        bearerToken,
        shareToken: extractShareToken(req),
        shareAlbumId: extractShareAlbumId(req),
        requestId: req.requestId,
      });
      res.status(200).json({ data: comment });
    } catch (error) {
      next(error);
    }
  },

  async updateComment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const callerId = requireCallerId(req);
      const bearerToken = getBearerToken(req);
      const { commentId } = req.params as unknown as CommentIdParams;
      const body = req.body as UpdateCommentBody;
      const comment = await commentService.updateComment({
        commentId,
        callerId,
        bearerToken,
        shareToken: extractShareToken(req),
        shareAlbumId: extractShareAlbumId(req),
        content: body.content,
        context: { correlationId: req.requestId },
      });
      res.status(200).json({ data: comment });
    } catch (error) {
      next(error);
    }
  },

  async deleteComment(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const callerId = requireCallerId(req);
      const bearerToken = getBearerToken(req);
      const { commentId } = req.params as unknown as CommentIdParams;
      await commentService.deleteComment({
        commentId,
        callerId,
        bearerToken,
        shareToken: extractShareToken(req),
        shareAlbumId: extractShareAlbumId(req),
        context: { correlationId: req.requestId },
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
};

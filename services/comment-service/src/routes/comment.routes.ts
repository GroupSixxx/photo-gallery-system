import { Router } from 'express';
import { config } from '../config';
import { commentController } from '../controllers/comment.controller';
import { authenticate } from '../middleware/authenticate';
import { createRateLimiter } from '../middleware/rate-limit';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate';
import {
  commentIdParamsSchema,
  createCommentBodySchema,
  listCommentsQuerySchema,
  updateCommentBodySchema,
} from '../validators/comment.validators';

/**
 * Build the Comment REST router.
 *
 * A factory lets the Express app factory be called multiple times in tests with
 * isolated settings, such as enabling Redis-backed rate limiting.
 */
export function createCommentRouter(): Router {
  const commentRouter = Router();

  const commentReadLimiter = createRateLimiter({
    name: 'comment-read',
    max: config.RATE_LIMIT_READ_MAX,
  });
  const commentWriteLimiter = createRateLimiter({
    name: 'comment-write',
    max: config.RATE_LIMIT_WRITE_MAX,
  });

  commentRouter.get(
    '/',
    commentReadLimiter,
    authenticate,
    validateQuery(listCommentsQuerySchema),
    commentController.listComments,
  );

  commentRouter.post(
    '/',
    commentWriteLimiter,
    authenticate,
    validateBody(createCommentBodySchema),
    commentController.createComment,
  );

  commentRouter.get(
    '/:commentId',
    commentReadLimiter,
    authenticate,
    validateParams(commentIdParamsSchema),
    commentController.getComment,
  );

  commentRouter.patch(
    '/:commentId',
    commentWriteLimiter,
    authenticate,
    validateParams(commentIdParamsSchema),
    validateBody(updateCommentBodySchema),
    commentController.updateComment,
  );

  commentRouter.delete(
    '/:commentId',
    commentWriteLimiter,
    authenticate,
    validateParams(commentIdParamsSchema),
    commentController.deleteComment,
  );

  return commentRouter;
}

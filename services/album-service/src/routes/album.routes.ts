import { Router } from 'express';
import { config } from '../config';
import { albumController } from '../controllers/album.controller';
import { authenticate, optionalAuthenticate } from '../middleware/authenticate';
import { createRateLimiter } from '../middleware/rate-limit';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate';
import {
  addAlbumMediaBodySchema,
  albumIdParamsSchema,
  albumMediaParamsSchema,
  createAlbumBodySchema,
  listAlbumMediaQuerySchema,
  listAlbumsQuerySchema,
  reorderAlbumMediaBodySchema,
  updateAlbumBodySchema,
} from '../validators/album.validators';

/**
 * Build the Album REST router.
 *
 * A factory (rather than a module singleton) lets the Express app factory be
 * called multiple times in tests with different validated settings, such as
 * enabling Redis-backed rate limiting.
 */
export function createAlbumRouter(): Router {
  const albumRouter = Router();

  const albumReadLimiter = createRateLimiter({
    name: 'album-read',
    max: config.RATE_LIMIT_READ_MAX,
  });
  const albumWriteLimiter = createRateLimiter({
    name: 'album-write',
    max: config.RATE_LIMIT_WRITE_MAX,
  });

  albumRouter.get(
    '/',
    albumReadLimiter,
    authenticate,
    validateQuery(listAlbumsQuerySchema),
    albumController.listAlbums,
  );

  albumRouter.post(
    '/',
    albumWriteLimiter,
    authenticate,
    validateBody(createAlbumBodySchema),
    albumController.createAlbum,
  );

  // More specific `/media/...` routes are registered before `/:albumId`.
  albumRouter.put(
    '/:albumId/media/order',
    albumWriteLimiter,
    authenticate,
    validateParams(albumIdParamsSchema),
    validateBody(reorderAlbumMediaBodySchema),
    albumController.reorderAlbumMedia,
  );

  albumRouter.get(
    '/:albumId/media',
    albumReadLimiter,
    optionalAuthenticate,
    validateParams(albumIdParamsSchema),
    validateQuery(listAlbumMediaQuerySchema),
    albumController.listAlbumMedia,
  );

  albumRouter.post(
    '/:albumId/media',
    albumWriteLimiter,
    authenticate,
    validateParams(albumIdParamsSchema),
    validateBody(addAlbumMediaBodySchema),
    albumController.addAlbumMedia,
  );

  albumRouter.delete(
    '/:albumId/media/:mediaId',
    albumWriteLimiter,
    authenticate,
    validateParams(albumMediaParamsSchema),
    albumController.removeAlbumMedia,
  );

  albumRouter.get(
    '/:albumId',
    albumReadLimiter,
    optionalAuthenticate,
    validateParams(albumIdParamsSchema),
    albumController.getAlbum,
  );

  albumRouter.patch(
    '/:albumId',
    albumWriteLimiter,
    authenticate,
    validateParams(albumIdParamsSchema),
    validateBody(updateAlbumBodySchema),
    albumController.updateAlbum,
  );

  albumRouter.delete(
    '/:albumId',
    albumWriteLimiter,
    authenticate,
    validateParams(albumIdParamsSchema),
    albumController.deleteAlbum,
  );

  return albumRouter;
}

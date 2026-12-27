import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticateInternalService } from '../middleware/authenticate-internal';
import { validateParams } from '../middleware/validate';
import { albumMediaRepository } from '../repositories/album-media.repository';
import { albumRepository } from '../repositories/album.repository';
import {
  albumMediaParamsSchema,
  type AlbumMediaParams,
} from '../validators/album.validators';

export function createInternalAlbumRouter(): Router {
  const router = Router();

  /**
   * Internal membership check used by Media Service to validate whether a media
   * item belongs to a shared album before granting VIEW access via an album
   * share token. Never exposed through Nginx or API Gateway.
   */
  router.get(
    '/:albumId/media/:mediaId',
    authenticateInternalService,
    validateParams(albumMediaParamsSchema),
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const { albumId, mediaId } = req.params as AlbumMediaParams;
        const album = await albumRepository.findActiveById(albumId);
        if (!album) {
          res.status(200).json({ data: { exists: false, ownerId: null } });
          return;
        }
        const membership = await albumMediaRepository.findByAlbumAndMedia(albumId, mediaId);
        res.status(200).json({ data: { exists: membership !== null, ownerId: album.ownerId } });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

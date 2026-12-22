import { Router } from 'express';
import {
  deleteMediaController,
  getMediaContentController,
  getMediaController,
  listMediaController,
  uploadMediaController,
} from '../controllers/media.controller';
import { authenticate } from '../middleware/authenticate';
import { uploadSingleImage } from '../middleware/upload';

export const mediaRouter = Router();

mediaRouter.use(authenticate);

mediaRouter.post('/', uploadSingleImage, uploadMediaController);
mediaRouter.get('/', listMediaController);
mediaRouter.get('/:mediaId', getMediaController);
mediaRouter.get('/:mediaId/content', getMediaContentController);
mediaRouter.delete('/:mediaId', deleteMediaController);

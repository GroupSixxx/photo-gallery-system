import { Router } from 'express';
import {
  deleteMediaController,
  getMediaContentController,
  getMediaController,
  listMediaController,
  uploadMediaController,
} from '../controllers/media.controller';
import { authenticate, optionalAuthenticate } from '../middleware/authenticate';
import { uploadSingleImage } from '../middleware/upload';

export const mediaRouter = Router();

// Mutating and own-listing endpoints always require authenticated user identity.
mediaRouter.post('/', authenticate, uploadSingleImage, uploadMediaController);
mediaRouter.get('/', authenticate, listMediaController);
mediaRouter.delete('/:mediaId', authenticate, deleteMediaController);

// Single-item read/content routes allow optional public share-token authorization (D-07).
mediaRouter.get('/:mediaId', optionalAuthenticate, getMediaController);
mediaRouter.get('/:mediaId/content', optionalAuthenticate, getMediaContentController);

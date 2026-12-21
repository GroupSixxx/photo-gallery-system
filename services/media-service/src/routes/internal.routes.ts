import { Router } from 'express';
import { recordProcessingResultController } from '../controllers/media.controller';
import { authenticateInternalWorker } from '../middleware/authenticate-internal';

/**
 * Internal-only endpoints — MUST NOT be exposed through Nginx or API Gateway.
 */
export const internalRouter = Router();

internalRouter.post(
  '/media-items/:mediaId/processing-results',
  authenticateInternalWorker,
  recordProcessingResultController,
);

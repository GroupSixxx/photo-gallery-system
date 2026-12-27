import { Router } from 'express';
import { config } from '../config';
import { sharingController } from '../controllers/sharing.controller';
import { authenticate, optionalAuthenticate } from '../middleware/authenticate';
import { createRateLimiter } from '../middleware/rate-limit';
import {
  validateBody,
  validateParams,
  validateQuery,
} from '../middleware/validate';
import {
  accessCheckBodySchema,
  createShareBodySchema,
  listSharesQuerySchema,
  resolvePublicShareBodySchema,
  shareIdParamsSchema,
  updateShareBodySchema,
} from '../validators/sharing.validators';

/**
 * Build the Sharing REST router.
 *
 * A factory lets the Express app factory be called multiple times in tests with
 * isolated settings, such as enabling Redis-backed rate limiting.
 */
export function createSharingRouter(): Router {
  const router = Router();

  const readLimiter = createRateLimiter({
    name: 'sharing-read',
    max: config.RATE_LIMIT_READ_MAX,
  });
  const writeLimiter = createRateLimiter({
    name: 'sharing-write',
    max: config.RATE_LIMIT_WRITE_MAX,
  });
  const publicLimiter = createRateLimiter({
    name: 'sharing-public',
    max: config.RATE_LIMIT_PUBLIC_MAX,
  });

  // Outgoing & incoming listing routes must precede /:shareId param routes.
  router.get(
    '/shares',
    readLimiter,
    authenticate,
    validateQuery(listSharesQuerySchema),
    sharingController.listOutgoingShares,
  );

  router.get(
    '/shares/incoming',
    readLimiter,
    authenticate,
    validateQuery(listSharesQuerySchema),
    sharingController.listIncomingShares,
  );

  router.post(
    '/shares',
    writeLimiter,
    authenticate,
    validateBody(createShareBodySchema),
    sharingController.createShare,
  );

  router.get(
    '/shares/:shareId',
    readLimiter,
    authenticate,
    validateParams(shareIdParamsSchema),
    sharingController.getShare,
  );

  router.patch(
    '/shares/:shareId',
    writeLimiter,
    authenticate,
    validateParams(shareIdParamsSchema),
    validateBody(updateShareBodySchema),
    sharingController.updateShare,
  );

  router.delete(
    '/shares/:shareId',
    writeLimiter,
    authenticate,
    validateParams(shareIdParamsSchema),
    sharingController.revokeShare,
  );

  // Public share resolution & cross-service access evaluation use POST bodies
  // so raw opaque tokens never appear in URLs or HTTP access logs.
  router.post(
    '/public/resolve',
    publicLimiter,
    optionalAuthenticate,
    validateBody(resolvePublicShareBodySchema),
    sharingController.resolvePublicShare,
  );

  router.post(
    '/access-checks',
    readLimiter,
    optionalAuthenticate,
    validateBody(accessCheckBodySchema),
    sharingController.checkAccess,
  );

  return router;
}

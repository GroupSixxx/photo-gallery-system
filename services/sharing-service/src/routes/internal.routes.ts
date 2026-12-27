import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateInternalService } from '../middleware/authenticate-internal';
import { validateBody } from '../middleware/validate';
import { sharingService } from '../services/sharing.service';
import { accessCheckBodySchema } from '../validators/sharing.validators';

const internalAccessCheckSchema = accessCheckBodySchema.extend({
  actorUserId: z.uuid('actorUserId must be a valid UUID.').nullable().optional(),
});

/**
 * Internal-only endpoints — MUST NOT be exposed through Nginx or API Gateway.
 * Lets authenticated backend services evaluate user or anonymous public share-token
 * access without trusting client-supplied identity headers (D-07 / D-16).
 */
export const internalRouter = Router();

internalRouter.post(
  '/sharing/access-checks',
  authenticateInternalService,
  validateBody(internalAccessCheckSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const body = req.body as z.infer<typeof internalAccessCheckSchema>;
      const result = await sharingService.checkAccess(body.actorUserId ?? null, {
        resourceType: body.resourceType,
        resourceId: body.resourceId,
        requiredPermission: body.requiredPermission,
        ...(body.shareToken !== undefined ? { shareToken: body.shareToken } : {}),
      });
      res.status(200).json({ data: result });
    } catch (error) {
      next(error);
    }
  },
);

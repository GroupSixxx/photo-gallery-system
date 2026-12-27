import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticateInternalService } from '../middleware/authenticate-internal';
import { validateParams } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { userIdParamsSchema } from '../validators/common.validators';

/**
 * Internal-only endpoints — MUST NOT be exposed through Nginx or API Gateway.
 * Serves Notification Service's system-initiated contact lookup (D-12 / D-16)
 * using the read-only AuthUserProjection email (User Service never modifies it).
 */
export const internalRouter = Router();

internalRouter.get(
  '/users/:userId/notification-contact',
  authenticateInternalService,
  validateParams(userIdParamsSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = String(req.params.userId).toLowerCase();

      const [authProjection, profile, preference] = await Promise.all([
        prisma.authUserProjection.findUnique({ where: { userId } }),
        prisma.profile.findUnique({ where: { userId } }),
        prisma.userPreference.findUnique({ where: { userId } }),
      ]);

      if (!authProjection?.email) {
        next(new AppError(404, 'NOT_FOUND', 'Notification contact not found.'));
        return;
      }

      res.status(200).json({
        data: {
          userId,
          displayName: profile?.displayName ?? 'there',
          locale: preference?.locale ?? 'en',
          contactEmail: authProjection.email,
          notificationPreferences: {
            emailEnabled: preference?.emailEnabled ?? true,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

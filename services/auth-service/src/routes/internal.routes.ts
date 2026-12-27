import { Router, type NextFunction, type Request, type Response } from 'express';
import { internalAuthController } from '../controllers/auth.controller';
import { authenticateInternalService } from '../middleware/authenticate-internal';
import { validateBody } from '../middleware/validate';
import { lookupUserByEmailBodySchema } from '../validators/auth.validators';

/**
 * Internal-only endpoints — MUST NOT be exposed through Nginx or API Gateway.
 * Provides a minimal email -> userId lookup for Sharing Service recipient resolution.
 */
export const internalRouter = Router();

internalRouter.post(
  '/users/lookup-by-email',
  authenticateInternalService,
  validateBody(lookupUserByEmailBodySchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await internalAuthController.lookupUserByEmail(req, res);
    } catch (error) {
      next(error);
    }
  },
);

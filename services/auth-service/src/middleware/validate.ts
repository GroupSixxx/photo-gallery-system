import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import { Errors } from '../utils/errors';

/**
 * Validate `req.body` against a Zod schema and replace it with the parsed
 * (trimmed/normalized) value. Validation errors become 400 VALIDATION_ERROR
 * with per-field details through the central error handler.
 */
export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.map((segment) => String(segment)).join('.') || 'body',
        message: issue.message,
      }));
      next(Errors.validation(details));
      return;
    }

    req.body = result.data;
    next();
  };
}

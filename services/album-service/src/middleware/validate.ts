import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import { Errors } from '../utils/errors';

function validationDetails(
  error: { issues: Array<{ path: PropertyKey[]; message: string }> },
  fallbackField: string,
): Array<{ field: string; message: string }> {
  return error.issues.map((issue) => ({
    field: issue.path.map((segment) => String(segment)).join('.') || fallbackField,
    message: issue.message,
  }));
}

/**
 * Validate `req.body` against a Zod schema and replace it with the parsed
 * (trimmed/normalized) value. Validation errors become 400 VALIDATION_ERROR
 * with per-field details through the central error handler.
 */
export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      next(Errors.validation(validationDetails(result.error, 'body')));
      return;
    }

    req.body = result.data;
    next();
  };
}

/**
 * Validate route parameters against a strict Zod object schema.
 */
export function validateParams<T extends Record<string, string>>(
  schema: ZodType<T>,
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      next(Errors.validation(validationDetails(result.error, 'params')));
      return;
    }

    req.params = result.data as unknown as Request['params'];
    next();
  };
}

/**
 * Validate query parameters against a strict Zod object schema. The parsed
 * value is attached to `req.validatedQuery` because Express treats the raw
 * `req.query` getter as read-only in some configurations.
 */
export function validateQuery<T>(schema: ZodType<T>): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);

    if (!result.success) {
      next(Errors.validation(validationDetails(result.error, 'query')));
      return;
    }

    req.validatedQuery = result.data;
    next();
  };
}

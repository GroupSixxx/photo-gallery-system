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

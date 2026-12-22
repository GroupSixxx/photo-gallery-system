import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middleware/error-handler';
import { AppError } from '../../src/utils/errors';

function mockResponse() {
  const res = {
    headersSent: false,
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as Response & { statusCode: number; body: unknown };
}

describe('errorHandler middleware', () => {
  it('translates AppError with requestId', () => {
    const req = { requestId: 'req-123' } as unknown as Request;
    const res = mockResponse();
    const next = vi.fn() as NextFunction;

    errorHandler(new AppError(403, 'FORBIDDEN', 'Denied'), req, res, next);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'Denied',
        requestId: 'req-123',
      },
    });
  });

  it('sanitizes unexpected errors as 500 INTERNAL_ERROR', () => {
    const req = { requestId: 'req-999' } as unknown as Request;
    const res = mockResponse();
    const next = vi.fn() as NextFunction;

    errorHandler(new Error('postgresql://secret@postgres:5432/comment_db'), req, res, next);

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId: 'req-999',
      },
    });
  });
});

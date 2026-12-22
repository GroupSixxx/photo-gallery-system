import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middleware/error-handler';
import { AppError } from '../../src/utils/errors';

function makeResponse() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const res = {
    headersSent: false,
    status,
  } as unknown as Response;
  return { res, status, json };
}

describe('Central error handler', () => {
  it('serializes AppError with standard envelope and request id', () => {
    const { res, status, json } = makeResponse();
    const req = { requestId: 'req-123' } as Request;
    const next = vi.fn() as unknown as NextFunction;

    errorHandler(new AppError(403, 'FORBIDDEN', 'Denied.', [{ field: 'x', message: 'no' }]), req, res, next);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'FORBIDDEN',
        message: 'Denied.',
        details: [{ field: 'x', message: 'no' }],
        requestId: 'req-123',
      },
    });
  });

  it('hides unexpected errors and logs a redacted reason', () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { res, status, json } = makeResponse();
    const req = { requestId: 'req-500' } as Request;
    const next = vi.fn() as unknown as NextFunction;

    errorHandler(
      new Error('connection failed postgresql://user:hunter2@db:5432/album_db'),
      req,
      res,
      next,
    );

    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId: 'req-500',
      },
    });
    const logged = String(stderr.mock.calls.map((call) => call[0]).join(''));
    expect(logged).not.toContain('hunter2');
    expect(logged).toContain('[REDACTED]');
    stderr.mockRestore();
  });

  it('passes the error on when headers were already sent', () => {
    const res = { headersSent: true } as Response;
    const next = vi.fn() as unknown as NextFunction;
    const error = new Error('late');

    errorHandler(error, { requestId: 'req' } as Request, res, next);

    expect(next).toHaveBeenCalledWith(error);
  });
});

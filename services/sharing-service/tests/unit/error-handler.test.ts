import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler';
import { Errors } from '../../src/utils/errors';

function mockResponse(): {
  res: Response;
  status: ReturnType<typeof vi.fn>;
  json: ReturnType<typeof vi.fn>;
} {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  return {
    res: { headersSent: false, status } as unknown as Response,
    status,
    json,
  };
}

describe('Express error handler middleware', () => {
  it('formats AppError cleanly including requestId', () => {
    const { res, status, json } = mockResponse();
    const req = { requestId: 'req-42' } as Request;

    errorHandler(Errors.shareExpired(), req, res, vi.fn() as NextFunction);

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'SHARE_EXPIRED',
        message: 'Share link has expired.',
        requestId: 'req-42',
      },
    });
  });

  it('maps malformed JSON syntax errors and 413 payload errors', () => {
    const req = { requestId: 'req-99' } as Request;

    const r1 = mockResponse();
    errorHandler({ type: 'entity.parse.failed' }, req, r1.res, vi.fn());
    expect(r1.status).toHaveBeenCalledWith(400);
    expect(r1.json.mock.calls[0]?.[0].error.code).toBe('VALIDATION_ERROR');

    const r2 = mockResponse();
    errorHandler({ type: 'entity.too.large' }, req, r2.res, vi.fn());
    expect(r2.status).toHaveBeenCalledWith(413);
    expect(r2.json.mock.calls[0]?.[0].error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('masks unexpected errors as 500 INTERNAL_ERROR and generates 404 on unknown route', () => {
    const req = { requestId: 'req-500' } as Request;
    const { res, status, json } = mockResponse();

    errorHandler(new Error('postgresql://user:pass@db/sharing_db'), req, res, vi.fn());
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId: 'req-500',
      },
    });

    const next = vi.fn();
    notFoundHandler(req, res, next);
    expect(next.mock.calls[0]?.[0]).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });
});

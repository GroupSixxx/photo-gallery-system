import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/middleware/error-handler';
import { requestContext } from '../../src/middleware/request-context';
import { AppError, Errors } from '../../src/utils/errors';

function buildApp(): express.Express {
  const app = express();
  app.use(requestContext);
  app.use(express.json({ limit: '1kb' }));

  app.get('/app-error', () => {
    throw new AppError(409, 'CONFLICT', 'Already exists.', [{ field: 'x', message: 'bad' }]);
  });
  app.get('/validation', () => {
    throw Errors.validation([{ field: 'displayName', message: 'too long' }]);
  });
  app.get('/internal', () => {
    throw new Error('postgresql://user:secret@db:5432/user_db failed SQL SELECT');
  });
  app.post('/echo', (req, res) => {
    res.json(req.body);
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('standard error envelope and request ids', () => {
  const app = buildApp();

  it('formats AppError with stable code, details and requestId', async () => {
    const response = await request(app).get('/app-error');

    expect(response.status).toBe(409);
    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.body).toEqual({
      error: {
        code: 'CONFLICT',
        message: 'Already exists.',
        details: [{ field: 'x', message: 'bad' }],
        requestId: response.headers['x-request-id'],
      },
    });
  });

  it('returns 400 VALIDATION_ERROR for malformed JSON without leaking parser details', async () => {
    const response = await request(app)
      .post('/echo')
      .set('Content-Type', 'application/json')
      .send('{"displayName": ');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details).toEqual([
      { field: 'body', message: 'Request body must be valid JSON.' },
    ]);
    expect(JSON.stringify(response.body)).not.toMatch(/SyntaxError|at JSON\.parse/);
  });

  it('returns 413 PAYLOAD_TOO_LARGE for oversized JSON bodies', async () => {
    const response = await request(app)
      .post('/echo')
      .send({ bio: 'a'.repeat(2048) });

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns 404 NOT_FOUND for unknown routes', async () => {
    const response = await request(app).get('/missing-route');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('hides unexpected error details and stack traces from clients', async () => {
    const response = await request(app).get('/internal');

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(response.body.error.message).toBe('An unexpected error occurred.');
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toMatch(/postgres|secret|SQL|SELECT|Error:|at /i);
  });
});

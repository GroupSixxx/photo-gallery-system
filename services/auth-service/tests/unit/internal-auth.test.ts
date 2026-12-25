import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../../src/config';
import { errorHandler } from '../../src/middleware/error-handler';
import { authenticateInternalService } from '../../src/middleware/authenticate-internal';

function buildInternalApp(): express.Express {
  const app = express();
  app.post('/internal/test', authenticateInternalService, (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe('authenticateInternalService middleware', () => {
  const originalToken = config.INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    config.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('fails closed with 503 when INTERNAL_SERVICE_TOKEN is not configured', async () => {
    config.INTERNAL_SERVICE_TOKEN = undefined;
    const response = await request(buildInternalApp())
      .post('/internal/test')
      .set('Authorization', 'Bearer anything');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('rejects missing, malformed, and wrong service credentials', async () => {
    config.INTERNAL_SERVICE_TOKEN = 'internal-service-token-at-least-32-characters';
    const app = buildInternalApp();

    const missing = await request(app).post('/internal/test');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHENTICATED');

    const wrong = await request(app)
      .post('/internal/test')
      .set('Authorization', 'Bearer wrong-token-at-least-32-characters-long');
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('FORBIDDEN');
  });

  it('allows requests carrying the configured service token', async () => {
    const token = 'internal-service-token-at-least-32-characters';
    config.INTERNAL_SERVICE_TOKEN = token;
    const response = await request(buildInternalApp())
      .post('/internal/test')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });
});

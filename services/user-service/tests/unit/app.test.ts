import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';

describe('Express app security and CORS baseline', () => {
  it('applies Helmet headers and disables x-powered-by', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['content-security-policy']).toBeTruthy();
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('allows GET/PATCH/OPTIONS preflight from allowlisted origins only', async () => {
    const allowed = await request(app)
      .options('/api/v1/users/me')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'authorization,content-type');

    expect(allowed.status).toBeLessThan(300);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(allowed.headers['access-control-allow-methods']).toContain('PATCH');
    expect(allowed.headers['access-control-allow-methods']).toContain('GET');
    expect(allowed.headers['access-control-allow-methods']).toContain('OPTIONS');
    expect(allowed.headers['access-control-allow-headers']).toMatch(/Authorization/i);

    const blocked = await request(app)
      .options('/api/v1/users/me')
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'PATCH');

    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });
});

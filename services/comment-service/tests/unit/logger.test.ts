import { describe, expect, it } from 'vitest';
import { redactSensitive } from '../../src/lib/logger';

describe('Logger redaction', () => {
  it('redacts sensitive object keys recursively', () => {
    const output = redactSensitive({
      requestId: 'req-1',
      password: 'secret-password',
      accessToken: 'abc',
      nested: {
        authorization: 'Bearer xyz',
        email: 'user@example.com',
        jwtSecret: 'supersecret',
      },
    }) as Record<string, unknown>;

    expect(output.requestId).toBe('req-1');
    expect(output.password).toBe('[REDACTED]');
    expect(output.accessToken).toBe('[REDACTED]');
    expect((output.nested as Record<string, unknown>).authorization).toBe('[REDACTED]');
    expect((output.nested as Record<string, unknown>).email).toBe('[REDACTED]');
    expect((output.nested as Record<string, unknown>).jwtSecret).toBe('[REDACTED]');
  });

  it('scrubs inline credentials, bearer tokens, and JWT strings', () => {
    const jwtExample =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl';
    const message =
      `failed postgresql://comment_service:mysecret@postgres:5432/comment_db with Bearer my_tok and ${jwtExample}`;

    const redacted = redactSensitive(message) as string;
    expect(redacted).not.toContain('mysecret');
    expect(redacted).not.toContain('my_tok');
    expect(redacted).not.toContain(jwtExample);
    expect(redacted).toContain('postgresql://[REDACTED]@postgres:5432/comment_db');
    expect(redacted).toContain('Bearer [REDACTED]');
    expect(redacted).toContain('[REDACTED_JWT]');
  });
});

import { describe, expect, it } from 'vitest';
import { redactSensitive } from '../../src/lib/logger';

describe('Album Service log redaction', () => {
  it('redacts sensitive keys recursively and in arrays', () => {
    const redacted = redactSensitive({
      password: 'p1',
      accessToken: 't1',
      nested: {
        authorization: 'Bearer abc.def.ghi',
        jwtSecret: 'secret',
        cookies: 'cookie',
        email: 'alice@example.com',
        safe: 'visible',
      },
      items: [{ refresh_token: 'r1', value: 'ok' }],
    }) as Record<string, unknown>;

    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.accessToken).toBe('[REDACTED]');
    expect(redacted.nested).toEqual({
      authorization: '[REDACTED]',
      jwtSecret: '[REDACTED]',
      cookies: '[REDACTED]',
      email: '[REDACTED]',
      safe: 'visible',
    });
    expect(redacted.items).toEqual([{ refresh_token: '[REDACTED]', value: 'ok' }]);
  });

  it('scrubs credential-bearing strings and nested JWTs', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJl';
    const redacted = redactSensitive({
      message: `postgresql://user:pass@db:5432/album_db amqp://u:p@rabbit:5672 redis://:pw@redis:6379`,
      header: `Bearer ${jwt}`,
      error: new Error(`request failed with ${jwt}`),
    }) as Record<string, unknown>;

    expect(redacted.message).toBe(
      'postgresql://[REDACTED]@db:5432/album_db amqp://[REDACTED]@rabbit:5672 redis://[REDACTED]@redis:6379',
    );
    expect(redacted.header).toBe('Bearer [REDACTED]');
    const error = redacted.error as { message: string };
    expect(error.message).toBe('request failed with [REDACTED_JWT]');
  });

  it('truncates deeply nested objects and preserves primitives/null', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: 'deep' } } } } } } };
    const redacted = redactSensitive(deep) as Record<string, unknown>;
    expect(JSON.stringify(redacted)).toContain('[Truncated]');
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive(1)).toBe(1);
    expect(redactSensitive(true)).toBe(true);
  });
});

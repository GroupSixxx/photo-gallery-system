import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger, redactSensitive } from '../../src/lib/logger';

describe('logger redaction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('redacts sensitive keys recursively without mutating the input', () => {
    const input = {
      requestId: 'req-1',
      password: 'plain-password',
      passwordHash: 'hash-value',
      authorization: 'Bearer abc.def.ghi',
      nested: {
        jwt: 'token-value',
        email: 'alice@example.com',
        safe: 'visible',
        list: [{ refreshToken: 'refresh-value', ok: true }],
      },
    };

    const result = redactSensitive(input);
    expect(result).toEqual({
      requestId: 'req-1',
      password: '[REDACTED]',
      passwordHash: '[REDACTED]',
      authorization: '[REDACTED]',
      nested: {
        jwt: '[REDACTED]',
        email: '[REDACTED]',
        safe: 'visible',
        list: [{ refreshToken: '[REDACTED]', ok: true }],
      },
    });
    expect(input.password).toBe('plain-password');
  });

  it('does not leak secrets or emails in emitted structured logs', () => {
    let output = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      output += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      return true;
    });

    logger.error('test message', {
      requestId: 'req-1',
      password: 'plain-password',
      email: 'alice@example.com',
      authorization: 'Bearer secret-token',
    });

    const record = JSON.parse(output.trim()) as Record<string, unknown>;
    expect(record).toMatchObject({
      level: 'error',
      service: 'user-service',
      message: 'test message',
      requestId: 'req-1',
      password: '[REDACTED]',
      email: '[REDACTED]',
      authorization: '[REDACTED]',
    });
    expect(output).not.toContain('plain-password');
    expect(output).not.toContain('alice@example.com');
    expect(output).not.toContain('secret-token');
  });

  it('scrubs credentials embedded in free-text strings and Error objects', () => {
    const result = redactSensitive({
      reason: 'postgresql://user_service:super-secret@postgres:5432/user_db failed',
      authorization: 'Bearer header.payload.signature',
      jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature',
      error: new Error('amqp://photo_gallery:rabbit-secret@rabbitmq:5672 failed'),
    }) as {
      reason: string;
      jwt: string;
      error: { message: string };
    };

    expect(result.reason).toBe('postgresql://[REDACTED]@postgres:5432/user_db failed');
    expect(result.jwt).toBe('[REDACTED]');
    expect(result.error.message).toBe('amqp://[REDACTED]@rabbitmq:5672 failed');
  });
});

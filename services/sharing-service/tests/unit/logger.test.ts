import { describe, expect, it } from 'vitest';
import { redactSensitive } from '../../src/lib/logger';

describe('Logger sensitive data redaction', () => {
  it('redacts tokens, hashes, passwords, emails, and credentials inside URLs and strings', () => {
    const redacted = redactSensitive({
      shareToken: 'super-secret-public-share-token',
      tokenHash: 'abcdef0123456789',
      authorization: 'Bearer abc.def.ghi',
      email: 'alice@example.com',
      dbUrl: 'postgresql://sharing_service:SecretPass@127.0.0.1:5436/sharing_db',
      amqpUrl: 'amqps://user:SecretAmqp@broker:5671',
      rawHeader: 'Bearer header.payload.signature',
      redisError: 'ECONNREFUSED 127.0.0.1:6380 password=secret',
      nested: {
        jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature',
        requestId: 'req-123',
      },
    }) as Record<string, unknown>;

    expect(redacted.shareToken).toBe('[REDACTED]');
    expect(redacted.tokenHash).toBe('[REDACTED]');
    expect(redacted.authorization).toBe('[REDACTED]');
    expect(redacted.email).toBe('[REDACTED]');
    expect(redacted.dbUrl).toBe('postgresql://[REDACTED]@127.0.0.1:5436/sharing_db');
    expect(redacted.amqpUrl).toBe('amqps://[REDACTED]@broker:5671');
    expect(redacted.rawHeader).toBe('Bearer [REDACTED]');
    expect(redacted.redisError).toBe('ECONNREFUSED 127.0.0.1:6380 password=[REDACTED]');

    const nested = redacted.nested as Record<string, unknown>;
    expect(nested.jwt).toBe('[REDACTED]');
    expect(nested.requestId).toBe('req-123');
  });
});

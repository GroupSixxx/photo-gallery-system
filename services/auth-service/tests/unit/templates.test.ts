import { describe, expect, it } from 'vitest';
import { buildPasswordResetEmail, buildVerificationEmail } from '../../src/templates/emails';

describe('email templates', () => {
  it('builds a verification email with the tokenized link and expiry text', () => {
    const content = buildVerificationEmail({
      token: 'abc_DEF-123',
      appBaseUrl: 'http://localhost:3000',
      expiresInSeconds: 86_400,
      expiresInHours: 24,
    });

    expect(content.subject).toMatch(/verify/i);
    expect(content.text).toContain('http://localhost:3000/verify-email?token=abc_DEF-123');
    expect(content.text).toContain('24 hours');
    expect(content.html).toContain('href="http://localhost:3000/verify-email?token=abc_DEF-123"');
  });

  it('builds a password reset email with the tokenized link and expiry text', () => {
    const content = buildPasswordResetEmail({
      token: 'reset_token-1',
      appBaseUrl: 'http://localhost:3000/',
      expiresInSeconds: 3_600,
      expiresInMinutes: 60,
    });

    expect(content.subject).toMatch(/reset/i);
    expect(content.text).toContain('http://localhost:3000/reset-password?token=reset_token-1');
    expect(content.text).toContain('1 hour');
    expect(content.html).toContain('reset-password?token=reset_token-1');
  });

  it('never emits raw HTML from the token or base URL', () => {
    const content = buildVerificationEmail({
      token: 'a"><script>alert(1)</script>',
      appBaseUrl: 'http://localhost:3000"onmouseover="alert(1)',
      expiresInSeconds: 3_600,
      expiresInHours: 1,
    });

    expect(content.html).not.toContain('<script>');
    expect(content.html).not.toContain('"onmouseover="');
    // The token is URL-encoded inside the link and the resulting link is
    // HTML-escaped, so angle brackets/quotes can never break out of the href.
    expect(content.html).toContain('%3Cscript%3E');
    expect(content.html).toContain('&quot;onmouseover=&quot;');
  });
});

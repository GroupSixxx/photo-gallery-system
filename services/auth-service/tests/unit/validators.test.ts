import { describe, expect, it } from 'vitest';
import {
  forgotPasswordBodySchema,
  loginBodySchema,
  refreshBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
  verifyEmailBodySchema,
} from '../../src/validators/auth.validators';

describe('request validators', () => {
  it('accepts a well-formed registration and trims the email', () => {
    const result = registerBodySchema.parse({
      email: '  Alice@Example.com ',
      password: 'CorrectHorse1',
    });
    expect(result).toEqual({ email: 'Alice@Example.com', password: 'CorrectHorse1' });
  });

  it('rejects invalid emails, short passwords, missing letters/numbers and overlong passwords', () => {
    expect(registerBodySchema.safeParse({ email: 'not-an-email', password: 'CorrectHorse1' }).success).toBe(false);
    expect(registerBodySchema.safeParse({ email: 'a@example.com', password: 'Short1' }).success).toBe(false);
    expect(registerBodySchema.safeParse({ email: 'a@example.com', password: 'allletters' }).success).toBe(false);
    expect(registerBodySchema.safeParse({ email: 'a@example.com', password: '12345678' }).success).toBe(false);
    expect(registerBodySchema.safeParse({ email: 'a@example.com', password: `${'a'.repeat(72)}1` }).success).toBe(false);
  });

  it('rejects unknown fields so unexpected data cannot reach services', () => {
    const result = registerBodySchema.safeParse({
      email: 'a@example.com',
      password: 'CorrectHorse1',
      role: 'admin',
    });
    expect(result.success).toBe(false);
  });

  it('requires an email and non-empty bounded password for login', () => {
    expect(loginBodySchema.safeParse({ email: 'a@example.com', password: 'x' }).success).toBe(true);
    expect(loginBodySchema.safeParse({ email: 'a@example.com', password: '' }).success).toBe(false);
    expect(loginBodySchema.safeParse({ email: 'a@example.com' }).success).toBe(false);
  });

  it('rejects short opaque tokens for refresh and verification', () => {
    expect(refreshBodySchema.safeParse({ refreshToken: 'too-short' }).success).toBe(false);
    expect(refreshBodySchema.safeParse({ refreshToken: 'a'.repeat(43) }).success).toBe(true);
    expect(verifyEmailBodySchema.safeParse({ token: 'short' }).success).toBe(false);
    expect(verifyEmailBodySchema.safeParse({ token: 'a'.repeat(43) }).success).toBe(true);
  });

  it('validates password reset bodies and enforces the password policy on the new password', () => {
    const valid = resetPasswordBodySchema.safeParse({
      token: 'a'.repeat(43),
      newPassword: 'NewPassword42',
    });
    expect(valid.success).toBe(true);
    expect(
      resetPasswordBodySchema.safeParse({ token: 'a'.repeat(43), newPassword: 'weak' }).success,
    ).toBe(false);
  });

  it('validates forgot-password emails', () => {
    expect(forgotPasswordBodySchema.safeParse({ email: 'a@example.com' }).success).toBe(true);
    expect(forgotPasswordBodySchema.safeParse({ email: 'nope' }).success).toBe(false);
  });
});

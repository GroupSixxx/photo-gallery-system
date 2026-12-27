import { z } from 'zod';

/**
 * Request-body validation schemas.
 *
 * Unknown keys are rejected (`strict`) so clients cannot smuggle unexpected
 * fields into service calls. Passwords are capped at 72 characters because
 * bcrypt ignores bytes beyond 72. Email length uses the RFC 5321 limit (254).
 */

const emailSchema = z
  .string()
  .trim()
  .min(1, 'Email is required')
  .max(254, 'Email must be at most 254 characters')
  .pipe(z.email('A valid email address is required'));

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .refine((value) => /[A-Za-z]/.test(value), 'Password must contain at least one letter')
  .refine((value) => /\d/.test(value), 'Password must contain at least one number');

const opaqueTokenSchema = z
  .string()
  .min(20, 'Token is invalid')
  .max(1024, 'Token is invalid');

export const registerBodySchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export const loginBodySchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(72, 'Password must be at most 72 characters'),
  })
  .strict();

export const refreshBodySchema = z
  .object({
    refreshToken: opaqueTokenSchema,
  })
  .strict();

export const logoutBodySchema = z.object({}).strict();

export const verifyEmailBodySchema = z
  .object({
    token: opaqueTokenSchema,
  })
  .strict();

export const resendVerificationBodySchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const forgotPasswordBodySchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export const resetPasswordBodySchema = z
  .object({
    token: opaqueTokenSchema,
    newPassword: passwordSchema,
  })
  .strict();

/** Internal-only email lookup used by Sharing Service to resolve share recipients. */
export const lookupUserByEmailBodySchema = z
  .object({
    email: emailSchema,
  })
  .strict();

export type RegisterBody = z.infer<typeof registerBodySchema>;
export type LoginBody = z.infer<typeof loginBodySchema>;
export type RefreshBody = z.infer<typeof refreshBodySchema>;
export type VerifyEmailBody = z.infer<typeof verifyEmailBodySchema>;
export type ResendVerificationBody = z.infer<typeof resendVerificationBodySchema>;
export type ForgotPasswordBody = z.infer<typeof forgotPasswordBodySchema>;
export type ResetPasswordBody = z.infer<typeof resetPasswordBodySchema>;
export type LookupUserByEmailBody = z.infer<typeof lookupUserByEmailBodySchema>;

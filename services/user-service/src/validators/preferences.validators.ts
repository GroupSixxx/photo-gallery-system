import { z } from 'zod';

/**
 * Request-body validation for User-owned preference updates.
 *
 * Unknown keys are rejected (`strict`). Auth-owned fields such as userId,
 * email, emailVerified, accountStatus, password and tokens are never part of
 * this schema and are rejected by the strict object definition.
 */

const localeSchema = z
  .string()
  .trim()
  .min(2, 'Locale must be at least 2 characters')
  .max(16, 'Locale must be at most 16 characters')
  .regex(
    /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/,
    'Locale must be a valid language tag such as "en" or "en-US"',
  );

const notificationPreferencesSchema = z
  .object({
    emailEnabled: z.boolean(),
  })
  .strict();

export const updatePreferencesBodySchema = z
  .object({
    locale: localeSchema.optional(),
    notificationPreferences: notificationPreferencesSchema.optional(),
  })
  .strict();

export type UpdatePreferencesBody = z.infer<typeof updatePreferencesBodySchema>;

import { z } from 'zod';

/**
 * Request-body validation for User-owned public profile updates.
 *
 * Unknown keys are rejected (`strict`) so clients cannot smuggle Auth-owned
 * fields such as userId, email, emailVerified, accountStatus, password or
 * token fields into a profile update.
 */

const displayNameSchema = z
  .string()
  .trim()
  .max(100, 'Display name must be at most 100 characters')
  .nullable();

const bioSchema = z.string().trim().max(500, 'Bio must be at most 500 characters').nullable();

export const updateProfileBodySchema = z
  .object({
    displayName: displayNameSchema.optional(),
    bio: bioSchema.optional(),
  })
  .strict();

export type UpdateProfileBody = z.infer<typeof updateProfileBodySchema>;

import { z } from 'zod';
import { isUuid } from '../utils/uuid';

/** Strict route parameter schema for a single `:userId` UUID path segment. */
export const userIdParamsSchema = z
  .object({
    userId: z.string().refine(isUuid, 'userId must be a valid UUID'),
  })
  .strict();

export type UserIdParams = z.infer<typeof userIdParamsSchema>;

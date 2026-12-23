import { z } from 'zod';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const shareFormSchema = z
  .object({
    mode: z.enum(['user', 'public']),
    recipientUserId: z.string().trim(),
    permission: z.enum(['VIEW', 'COMMENT', 'EDIT']),
    expiresAt: z.string().trim(),
  })
  .superRefine((values, ctx) => {
    if (values.mode === 'user') {
      if (!values.recipientUserId) {
        ctx.addIssue({
          code: 'custom',
          path: ['recipientUserId'],
          message: 'Recipient user ID is required for user shares.',
        });
      } else if (!UUID_REGEX.test(values.recipientUserId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['recipientUserId'],
          message: 'Recipient user ID must be a valid UUID.',
        });
      }
    }

    if (values.expiresAt) {
      const parsed = new Date(values.expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        ctx.addIssue({
          code: 'custom',
          path: ['expiresAt'],
          message: 'Please enter a valid expiration date and time.',
        });
      } else if (parsed.getTime() <= Date.now()) {
        ctx.addIssue({
          code: 'custom',
          path: ['expiresAt'],
          message: 'Expiration time must be in the future.',
        });
      }
    }
  });

export type ShareFormValues = z.infer<typeof shareFormSchema>;

export const updateShareSchema = z
  .object({
    permission: z.enum(['VIEW', 'COMMENT', 'EDIT']),
    expiresAt: z.string().trim(),
  })
  .superRefine((values, ctx) => {
    if (values.expiresAt) {
      const parsed = new Date(values.expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        ctx.addIssue({
          code: 'custom',
          path: ['expiresAt'],
          message: 'Please enter a valid expiration date and time.',
        });
      } else if (parsed.getTime() <= Date.now()) {
        ctx.addIssue({
          code: 'custom',
          path: ['expiresAt'],
          message: 'Expiration time must be in the future.',
        });
      }
    }
  });

export type UpdateShareFormValues = z.infer<typeof updateShareSchema>;

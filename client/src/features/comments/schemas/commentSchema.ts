import { z } from 'zod';

export const commentFormSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Please enter a comment.')
    .max(2000, 'Comment must be at most 2000 characters.'),
});

export type CommentFormValues = z.infer<typeof commentFormSchema>;

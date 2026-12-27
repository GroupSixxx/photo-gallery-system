import { z } from 'zod';

export const albumPurposeSchema = z.enum([
  'EXHIBITION',
  'WEDDING',
  'FRIENDS',
  'INDIVIDUAL',
  'GROUP',
  'OTHER',
]);

export const albumFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Title is required.')
    .max(120, 'Title must be at most 120 characters.'),
  description: z
    .string()
    .trim()
    .max(2000, 'Description must be at most 2000 characters.'),
  purpose: albumPurposeSchema,
});

export type AlbumFormValues = z.infer<typeof albumFormSchema>;

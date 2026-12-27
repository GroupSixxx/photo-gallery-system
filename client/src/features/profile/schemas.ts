import { z } from 'zod';

export const profileFormSchema = z.object({
  displayName: z
    .string()
    .trim()
    .max(100, 'Display name must be at most 100 characters'),
  bio: z.string().trim().max(500, 'Bio must be at most 500 characters'),
});
export type ProfileFormValues = z.infer<typeof profileFormSchema>;

export const localeOptions = [
  { value: 'en', label: 'English (en)' },
  { value: 'en-US', label: 'English (United States — en-US)' },
  { value: 'fr', label: 'French (fr)' },
  { value: 'am', label: 'Amharic (am)' },
] as const;

export const preferencesSchema = z.object({
  locale: z
    .string()
    .trim()
    .min(2, 'Locale must be at least 2 characters')
    .max(16, 'Locale must be at most 16 characters')
    .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, 'Enter a valid language tag such as en or en-US'),
  emailEnabled: z.boolean(),
});
export type PreferencesFormValues = z.infer<typeof preferencesSchema>;

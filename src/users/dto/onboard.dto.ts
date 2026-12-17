import { z } from 'zod';

// Names we don't want people to register.
const RESERVED = new Set(['admin', 'support', 'flicker', 'help', 'root', 'system', 'moderator']);

export const onboardSchema = z.object({
  username: z
    .string()
    .trim()                  // remove spaces at both ends
    .toLowerCase()           // the database only accepts lowercase
    .regex(/^[a-z0-9_.]{3,15}$/, 'Use 3 to 15 characters: letters, numbers, underscore or dot')
    .refine((value) => !RESERVED.has(value), 'This username is not available'),
  displayName: z.string().trim().min(1, 'Name is required').max(50, 'Name is too long'),
});

// The TypeScript type made from the schema: { username: string; displayName: string }.
export type OnboardDto = z.infer<typeof onboardSchema>;
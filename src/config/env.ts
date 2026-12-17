import { z } from 'zod';

// The list of variables we need, and what a valid one looks like.
// Laravel equivalent: like validating your .env at boot.
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),         // .env values are text, coerce makes it a number
  DATABASE_URL: z.string().url(),
  REDIS_HOST: z.string().default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().default(6379),
  CLERK_SECRET_KEY: z.string()
});

// A TypeScript type made from the list above, so the editor knows each variable's type.
export type Env = z.infer<typeof envSchema>;

// Nest calls this once at startup with everything from .env.
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${problems}`);
  }
  return result.data;
}
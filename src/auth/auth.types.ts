import type { Request } from 'express';

// What we know about the caller once the guard has checked them.
export interface AuthContext {
  clerkId: string;          // the person's id inside Clerk
  userId: string | null;    // their id in our users table, or null if they haven't onboarded yet
}

// A normal request, plus the `auth` field our guard adds.
export type AuthedRequest = Request & { auth?: AuthContext };
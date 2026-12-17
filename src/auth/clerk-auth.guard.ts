import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { verifyToken } from '@clerk/backend';
import { eq } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { DatabaseService } from '../database/database.service.js';
import { users } from '../database/schema.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import type { AuthedRequest } from './auth.types.js';

@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private readonly secretKey: string;

  // Nest hands us three helpers. Reflector reads sticky notes, DatabaseService talks to Postgres,
  // ConfigService reads your .env.
  constructor(
    private readonly reflector: Reflector,
    private readonly database: DatabaseService,
    config: ConfigService<Env, true>,
  ) {
    this.secretKey = config.get('CLERK_SECRET_KEY', { infer: true });
  }

  // Nest calls this before every route. Returning true lets the request through.
  // Throwing an error stops it. Like the handle() method of a Laravel auth middleware.
  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Step 1: is the route (or its controller) marked @Public()?
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    
    if (isPublic ) return true;
    if(context.getType()==='ws'){

      
      const socket = context.switchToWs().getClient()
      socket.data.user = {user:"hello"}
      return true
       } 
    // Step 2: pull the token out of "Authorization: Bearer <token>".
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    if (type !== 'Bearer' || !token) {
      throw new UnauthorizedException('Missing bearer token');
    } 

    // Step 3: ask Clerk's library to verify the stamp.
    const clerkId = await this.verify(token);

    // Step 4: find the matching profile in our own table (null on a first login).
    const [row] = await this.database.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.authProviderId, clerkId))
      .limit(1);

    // Step 5: remember who is calling, so routes can read it.
    request.auth = { clerkId, userId: row?.id ?? null };
    return true;
  }

  private async verify(token: string): Promise<string> {
    try {
      // Different versions of the Clerk library either return the data directly, wrapped in
      // { data }, or throw on failure. This handles all of those cases.
      const result = (await verifyToken(token, { secretKey: this.secretKey })) as unknown as {
        sub?: string;
        data?: { sub?: string };
      };
      const sub = result.data?.sub ?? result.sub;
      if (sub) return sub;
    } catch {
      // Fall through to the 401 below. We never reveal why verification failed.
    }
    throw new UnauthorizedException('Invalid or expired token');
  }
}
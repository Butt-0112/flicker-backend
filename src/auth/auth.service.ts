import { verifyToken } from "@clerk/backend";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import { ConfigService } from "@nestjs/config";
import { Env } from "../config/env.js";
import { users } from "../database/schema.js";
import { eq } from "drizzle-orm";


@Injectable()
export class AuthService {
    private readonly secretKey: string;

    constructor(
        private readonly database: DatabaseService,
        config: ConfigService<Env, true>,
    ) {
        this.secretKey = config.get('CLERK_SECRET_KEY', { infer: true });
    }
    async getUser(token: string) {
        const clerkId = await this.verify(token);
        const [row] = await this.database.db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.authProviderId, clerkId))
            .limit(1);

        return row;
    }
    async verify(token: string): Promise<string> {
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
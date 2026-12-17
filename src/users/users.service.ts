import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, ilike, isNull, like, ne, notExists, or, sql } from 'drizzle-orm';
import { uuidv7 } from '../common/uuid.js';
import { DatabaseService } from '../database/database.service.js';
import { blocks, friendships, users } from '../database/schema.js';
import type { OnboardDto } from './dto/onboard.dto.js';
export type Relation = 'none' | 'outgoing' | 'incoming' | 'friends';

// The only user columns we ever send to the app. authProviderId is left out on purpose.
export const publicColumns = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  avatarUrl: users.avatarUrl,
  createdAt: users.createdAt,
};

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name)
  constructor(private readonly database: DatabaseService) {
  }

  async findById(id: string) {
    const [row] = await this.database.db
      .select(publicColumns)
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row ?? null;
  }
  async SearchUser(query: string, clerkId: string, userId: string) {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];  

    const relation = sql<Relation>`CASE
    WHEN ${friendships.status} = 'accepted' THEN 'friends'
    WHEN ${friendships.status} = 'pending' AND ${friendships.requestedBy} = ${userId} THEN 'outgoing'
    WHEN ${friendships.status} = 'pending' THEN 'incoming'
    ELSE 'none' END`.as('relation');

    const escaped = q.replace(/[\\%_]/g, '\\$&')
    this.logger.log(clerkId)
    const rows = await this.database.db.select({
      ...publicColumns,
      relation
    }).from(users).leftJoin(friendships,
      and(
        eq(friendships.userLow, sql`LEAST(${users.id}, ${userId})`),
        eq(friendships.userHigh, sql`GREATEST(${users.id}, ${userId})`),
      ),
    ).where(
      and(
        or(
          ilike(users.username, `%${escaped}%`),
          ilike(users.displayName, `%${escaped}%`)
        ),
        ne(users.authProviderId, clerkId),
        isNull(users.deletedAt),
        notExists(this.database.db.select({ one: sql`1` }).from(blocks).where(
          or(
            and(eq(blocks.blockerId, users.id), eq(blocks.blockedId, userId)),
            and(eq(blocks.blockerId, userId), eq(blocks.blockedId, users.id)),
          )))
      )
    )
      .orderBy(asc(users.username))
      .limit(20)
    this.logger.log(rows)
    return rows
  }

  private async findByClerkId(clerkId: string) {
    const [row] = await this.database.db
      .select(publicColumns)
      .from(users)
      .where(eq(users.authProviderId, clerkId))
      .limit(1);
    return row ?? null;
  }

  async onboard(clerkId: string, dto: OnboardDto) {
    // Already onboarded (a retry or a double tap)? Return the existing profile.
    const existing = await this.findByClerkId(clerkId);
    if (existing) return existing;

    try {
      const [created] = await this.database.db
        .insert(users)
        .values({
          id: uuidv7(),
          authProviderId: clerkId,
          username: dto.username,
          displayName: dto.displayName,
        })
        .returning(publicColumns);   // returns the new row, like RETURNING in SQL
      return created;
    } catch (error) {
      // 23505 is Postgres's code for "a UNIQUE rule was broken".
      if (pgErrorCode(error) !== '23505') throw error;

      // Either this same person got in first (two requests at once), or the username is taken.
      const nowExisting = await this.findByClerkId(clerkId);
      if (nowExisting) return nowExisting;
      throw new ConflictException('That username is already taken');
    }
  }
}

// Depending on the Drizzle version, the Postgres error is either the error itself or in `.cause`.
function pgErrorCode(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}
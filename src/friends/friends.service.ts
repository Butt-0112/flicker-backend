import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Friendship, friendships, users } from '../database/schema.js';
import { sql ,eq,and, isNull} from 'drizzle-orm';
import { pairOf } from '../common/pairOf.js';
import { date } from 'zod';
import { timestamp } from 'drizzle-orm/pg-core';
import { publicColumns } from '../users/users.service.js';

@Injectable()
export class FriendsService {
    private logger = new Logger(FriendsService.name)
    
    constructor (private readonly db:DatabaseService){}
    async fetchAll(userId:string){
        const rows = await this.db.db.select(publicColumns).from(users).leftJoin(friendships, 
            and(
                eq(friendships.userLow, sql`LEAST(${userId}, ${users.id})`),
                eq(friendships.userHigh, sql`GREATEST(${userId}, ${users.id})`),
                eq(friendships.status, 'accepted')
            )).where(
                 and(
                eq(friendships.userLow, sql`LEAST(${userId}, ${users.id})`),
                eq(friendships.userHigh, sql`GREATEST(${userId}, ${users.id})`),
                eq(friendships.status, 'accepted')
            )  
            )
        this.logger.log(rows)
        return rows
    }
    async addFriend(userId:string, friendUserId:string){
        this.logger.log(userId, friendUserId)
        const {userLow, userHigh} = pairOf(userId, friendUserId)
        const [row] = await this.db.db.insert(friendships).values({
            userLow,
            userHigh,
            requestedBy:userId
        }).returning()
        this.logger.log(row)
        return row??null
    }
    async cancelFriendRequest(userId:string,friendUserId:string){
        const {userLow, userHigh} = pairOf(userId, friendUserId)

        const [deleted] =  await this.db.db.delete(friendships).where(
            and(
                eq(friendships.userLow, userLow),
                eq(friendships.userHigh,userHigh),
                eq(friendships.status, 'pending'),
                eq(friendships.requestedBy, userId)
            )).returning()
        return deleted
    }
    async acceptRequest(userId:string, friendUserId:string){
        const {userLow, userHigh} = pairOf(userId, friendUserId)
        const [updated] = await this.db.db.update(friendships).set({status:'accepted', acceptedAt: new Date() }).where(
            and(
                eq(friendships.userLow, userLow),
                eq(friendships.userHigh, userHigh),
                eq(friendships.requestedBy, friendUserId)
            )).returning()
        this.logger.log(updated)
        return updated;
    }
}

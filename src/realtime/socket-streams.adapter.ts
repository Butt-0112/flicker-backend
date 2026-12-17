import { IoAdapter } from '@nestjs/platform-socket.io'
import { ServerOptions, Server } from 'socket.io'
import {createAdapter} from '@socket.io/redis-streams-adapter'
import { RedisService } from '../redis/redis.service.js'
import { INestApplication, INestApplicationContext } from '@nestjs/common'
export class RedisStreamsAdapter extends IoAdapter {
    constructor (app:INestApplicationContext, private readonly redis:RedisService){super(app)}
    createIOServer(port: number, options?: ServerOptions): Server {
        const server:Server = super.createIOServer(port, options)
        server.adapter(createAdapter(this.redis.client))
        return server
    }
    
}
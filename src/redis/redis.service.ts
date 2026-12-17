import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { withTimeout } from '../common/with-timeout.js';

// @Injectable = sticky note: "other classes may borrow me".
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: Redis;          // the shared connection everyone borrows
  private readonly address: string;

  constructor(config: ConfigService<Env, true>) {
    const host = config.get('REDIS_HOST', { infer: true });
    const port = config.get('REDIS_PORT', { infer: true });
    this.address = `${host}:${port}`;
    this.client = new Redis({ host, port });
    // Without this listener, a Redis hiccup would crash the app with an unhandled error.
    this.client.on('error', (err) => this.logger.error(`Redis error: ${err.message}`));
  }

  // Runs once at startup. If Redis isn't answering within 5 seconds, we stop with a clear message.
  async onModuleInit() {
    try {
      await withTimeout(this.client.ping(), 5000, 'Redis');
    } catch {
      throw new Error(`Cannot reach Redis at ${this.address}. Is the container running?`);
    }
    this.logger.log('Redis connected');
  }

  // Used by the health endpoint. Returns 'PONG' when Redis is alive.
  ping() {
    return withTimeout(this.client.ping(), 2000, 'Redis');
  }

  // Runs on shutdown, so the connection closes cleanly.
  async onModuleDestroy() {
    await this.client.quit();
  }
}
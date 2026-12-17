import { Global, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Env } from '../config/env.js'; 
import { withTimeout } from '../common/with-timeout.js';

// @Injectable = sticky note: "other classes may borrow me".
  
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;     // a pool = a few reusable connections to Postgres
  readonly db: NodePgDatabase    // this is what you query with

  // Nest passes ConfigService in for us (like Laravel type-hinting in a constructor).
  constructor(config: ConfigService<Env, true>) {
    this.pool = new Pool({
      connectionString: config.get('DATABASE_URL', { infer: true }),
      max: 10,                      // at most 10 connections at once
    });

    // Without this, an idle connection dropping would crash the whole app.
    this.pool.on('error', (err) => this.logger.error(`Postgres pool error: ${err.message}`));

    this.db = drizzle({ client: this.pool });
  }
 async ping() {
    await withTimeout(this.pool.query('SELECT 1'), 2000, 'Postgres');
  }
  
  // Runs once at startup. If Postgres is unreachable, we fail loudly right here.
  async onModuleInit() {
    await this.pool.query('SELECT 1');
    this.logger.log('Postgres connected');
  }

  // Runs when the app shuts down, so connections close cleanly.
  async onModuleDestroy() {
    await this.pool.end();
  }
}

import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';
import { Public } from '../auth/public.decorator.js';

@ApiTags('health')      // sticky note: "group me under 'health' in the API docs page"
@Public()
@Controller('health')   // sticky note: "I answer URLs starting with /health"
export class HealthController {
  // Nest hands us both services. They come from the global modules, so no imports are needed.
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  @Get()                // sticky note: "run me on GET /health"
  async check() {
    // allSettled = run both checks and wait for both, even if one fails.
    const [pg, rd] = await Promise.allSettled([this.database.ping(), this.redis.ping()]);
    const result = {
      status: 'ok',
      postgres: pg.status === 'fulfilled' ? 'up' : 'down',
      redis: rd.status === 'fulfilled' ? 'up' : 'down',
    };
    if (result.postgres === 'down' || result.redis === 'down') {
      // 503 is the standard status that tells monitors "I'm not healthy".
      throw new ServiceUnavailableException({ ...result, status: 'degraded' });
    }
    return result;
  }
}
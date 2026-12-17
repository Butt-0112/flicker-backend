import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { UsersModule } from './users/users.module.js';
import { DevicesModule } from './devices/devices.module.js';
import { FriendsModule } from './friends/friends.module.js';
import { BlocksModule } from './blocks/blocks.module.js';
import { MediaModule } from './media/media.module.js';
import { SnapsModule } from './snaps/snaps.module.js';
import { InboxModule } from './inbox/inbox.module.js';
import { ExpiryModule } from './expiry/expiry.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { StreaksModule } from './streaks/streaks.module.js';
import { SyncModule } from './sync/sync.module.js';
import { StoriesModule } from './stories/stories.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { MaintenanceModule } from './maintenance/maintenance.module.js';
import { DatabaseModule } from './database/database.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { QueueModule } from './queue/queue.module.js';
import { AuthModule } from './auth/auth.module.js';
import { HealthModule } from './health/health.module.js';
import { ConfigModule, ConfigService } from '@nestjs/config'
import { validateEnv } from './config/env.js';
import { BullModule } from '@nestjs/bullmq';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
  BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get<string>('REDIS_HOST'),
          port: configService.get<number>('REDIS_PORT'),
        },
      }),
    }), 
    UsersModule,
    DevicesModule,
    FriendsModule,
    BlocksModule,
    MediaModule,
    SnapsModule,
    InboxModule,
    ExpiryModule,
    OutboxModule,
    NotificationsModule,
    RealtimeModule,
    StreaksModule,
    SyncModule,
    StoriesModule,
    ReportsModule,
    MaintenanceModule,
    DatabaseModule,
    RedisModule,
    StorageModule,
    QueueModule,
    AuthModule,
    HealthModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule { }

import { Module } from '@nestjs/common';
import { SnapsController } from './snaps.controller.js';
import { SnapsService } from './snaps.service.js';

@Module({
  controllers: [SnapsController],
  providers: [SnapsService]
})
export class SnapsModule {}

import { Module } from '@nestjs/common';
import { StreaksService } from './streaks.service.js';

@Module({
  providers: [StreaksService]
})
export class StreaksModule {}

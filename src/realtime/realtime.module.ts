import { Module } from '@nestjs/common';
import { RealtimeGateway } from './realtime.gateway.js'; 
import { AuthModule } from '../auth/auth.module.js';

@Module({
  providers: [RealtimeGateway],
  imports:[AuthModule]
})
export class RealtimeModule {}

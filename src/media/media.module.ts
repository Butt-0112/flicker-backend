import { Module } from '@nestjs/common';
import { MediaService } from './media.service.js';

@Module({
  providers: [MediaService]
})
export class MediaModule {}

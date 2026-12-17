import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { RedisStreamsAdapter } from './realtime/socket-streams.adapter.js';
import { RedisService } from './redis/redis.service.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const redis = app.get(RedisService)
  app.useWebSocketAdapter(new RedisStreamsAdapter(app, redis))
  app.enableShutdownHooks();   // runs the "close connections" code on Ctrl+C

  const config = app.get<ConfigService<Env, true>>(ConfigService);
 
  if (config.get('NODE_ENV', { infer: true }) !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Flicker API')
      .setVersion('0.1')
      .addBearerAuth()          
      .build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  // 0.0.0.0 = accept connections from other devices, so your phone can reach it later.
  await app.listen(config.get('PORT', { infer: true }), '0.0.0.0');
}
bootstrap();
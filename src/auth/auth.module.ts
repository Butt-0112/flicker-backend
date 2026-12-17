import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ClerkAuthGuard } from './clerk-auth.guard.js';
import { AuthService } from './auth.service.js';

@Module({
    providers:[
        AuthService,

        { provide: APP_GUARD, useClass: ClerkAuthGuard },
    ],
    exports:[AuthService]
})
export class AuthModule {}

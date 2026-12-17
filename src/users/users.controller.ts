import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { Auth } from '../auth/auth.decorator.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { onboardSchema, type OnboardDto } from './dto/onboard.dto.js';
import { UsersService } from './users.service.js';
import { Public } from '../auth/public.decorator.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // GET /users/me: who am I, and do I still need to choose a username?
  @Get('me')
  async me(@Auth() auth: AuthContext) {
    if (!auth.userId) return { needsOnboarding: true, user: null };
    return { needsOnboarding: false, user: await this.users.findById(auth.userId) };
  }
 
  @Get('find')
  async search( @Auth() auth:AuthContext,@Query('name') name:string){
   return await this.users.SearchUser(name, auth.clerkId, auth.userId!)
  }
  // POST /users/onboard: create my profile.
  // @Body(pipe) runs the pipe on the request body before the method is called.
  @Post('onboard')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['username', 'displayName'],
      properties: {
        username: { type: 'string', example: 'ali_k', description: '3-30 chars: a-z, 0-9, _ or .' },
        displayName: { type: 'string', example: 'Ali K' },
      },
    },
  })

  onboard(
    @Auth() auth: AuthContext,
    @Body(new ZodValidationPipe(onboardSchema)) body: OnboardDto,
  ) {
    return this.users.onboard(auth.clerkId, body);
  }
}
import { Body, Controller , Get, Post  , Req } from '@nestjs/common';
import { Auth } from '../auth/auth.decorator.js';
import type {  AuthContext } from '../auth/auth.types.js';
 
import {   addFriendSchema } from './dto/addFriend.dto.js';
import type { addFriendDto } from './dto/addFriend.dto.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { FriendsService } from './friends.service.js';

@Controller('friends')
export class FriendsController {
    constructor(private readonly friends:FriendsService){}
   
    @Get('fetchAll')
    getAllFriends(@Auth() auth:AuthContext){
      return this.friends.fetchAll(auth.userId!)
    }
    @Post('requests/add')
      handleAddFriend(@Auth() auth:AuthContext, @Body(new ZodValidationPipe(addFriendSchema)) body:addFriendDto){
       return this.friends.addFriend(auth.userId!, body.friendUserId )
    }
    @Post('requests/cancel')
      cancelFriendRequest(@Auth() auth:AuthContext, @Body(new ZodValidationPipe(addFriendSchema)) body:addFriendDto){
       return this.friends.cancelFriendRequest(auth.userId!, body.friendUserId )
    }
    @Post('requests/accept')
      acceptRequest(@Auth() auth:AuthContext, @Body(new ZodValidationPipe(addFriendSchema)) body:addFriendDto){
       return this.friends.acceptRequest(auth.userId!, body.friendUserId )
    }
}

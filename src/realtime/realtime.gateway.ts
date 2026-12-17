import { ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
 
import  {Socket, Server} from 'socket.io'
import { createSocketAuthMiddleware } from './socketAuthMiddleWare.js';
import { AuthService } from '../auth/auth.service.js';
 
 
@WebSocketGateway()
export class RealtimeGateway implements OnGatewayConnection, OnGatewayInit{
  
  @WebSocketServer() 
  private readonly server: Server;
  constructor(private readonly authservice:AuthService){}
  
  afterInit(server:Server = this.server) {
    // server.use(createSocketAuthMiddleware(this.authservice))
    
  }
   async handleConnection(@ConnectedSocket() client: Socket) {
    console.log(

      client.id
    )
    await client.join(client.id)
     
   }
  @SubscribeMessage('message')
  handleMessage(@ConnectedSocket() client: Socket, @MessageBody() payload: any): string {
    console.log(payload) 
    this.server.to(payload.to).emit('onmessage',payload)
     
    return 'Hello world!';
  }
}

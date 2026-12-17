import { Socket } from 'socket.io'; 
import { AuthService } from '../auth/auth.service.js';

export type SocketAuthMiddleware = (
  socket: Socket,
  next: (err?: Error) => void,
) => void;

export const createSocketAuthMiddleware = (
   AuthService: AuthService
): SocketAuthMiddleware => {
  return async (socket: Socket, next) => {
    try {
      // Extract token from handshake.auth or Authorization header
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.authorization?.split(' ')[1];

      if (!token) {
        return next(new Error('Unauthorized: Missing token'));
      }

      // Verify token and attach user data to the socket instance
      const user= await  AuthService.getUser(token)

      socket.data.user = user

      next();
    } catch (err) {
      next(new Error('Unauthorized: Invalid token'));
    }
  };
};

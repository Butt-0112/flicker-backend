import { z } from 'zod'
 
export const addFriendSchema = z.object({ 
    friendUserId: z.uuid('Bad UUID')

})

export type addFriendDto = z.infer<typeof addFriendSchema>
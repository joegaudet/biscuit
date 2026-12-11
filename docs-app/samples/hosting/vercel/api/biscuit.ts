// api/biscuit.ts: the web process as one Vercel Function. NOT RUN: nobody deployed this file.
import { createHandler } from '@biscuit-ts/server'
import { biscuit } from '../../../quick-start/shared.ts'
import { userOfSession } from '../../../host-app.ts'

const handler = createHandler(biscuit, {
  publicUrl: 'https://app.example.com',
  sessionSecret: process.env.BISCUIT_SESSION_SECRET!,
  authenticate: async request => {
    const user = await userOfSession(request)
    return user ? { tenant: user.orgId, userId: user.id } : null
  },
})

// The Biscuit handler takes a Fetch `Request` and gives a `Response`.
export const GET = handler
export const POST = handler
export const DELETE = handler
export const OPTIONS = handler

// web.ts: the web process. It serves OAuth, webhooks, the API and MCP.
import { createHandler } from '@biscuit-ts/server'
import { listen } from '@biscuit-ts/server/node'
import { biscuit, store } from './shared.ts'
import { userOfSession } from '../host-app.ts'

await store.migrate()

const handler = createHandler(biscuit, {
  publicUrl: 'https://app.example.com',
  sessionSecret: process.env.BISCUIT_SESSION_SECRET!,
  afterConnect: '/settings/connections',
  // Your own session check says who the caller is. `null` gives a 401.
  authenticate: async request => {
    const user = await userOfSession(request)
    return user ? { tenant: user.orgId, userId: user.id } : null
  },
})

const { url } = await listen(handler, { port: 3000, hostname: '0.0.0.0' })
console.log(`Biscuit web process at ${url}${handler.basePath}`)

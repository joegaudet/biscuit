// main.ts: start the box with PGlite on disk. Run it with `node main.ts` (Node 24).
import { PGlite } from '@electric-sql/pglite'
import { envSecrets } from '@biscuit-ts/server'
import { pgliteDb } from '@biscuit-ts/store'
import { github } from '@biscuit-ts/github'
import { startBox } from './box.ts'
import { connectionsOf, isAdmin, userOfSession } from '../../host-app.ts'

const box = await startBox({
  db: pgliteDb(new PGlite('./.biscuit-data')),
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
  connectors: [github],
  secrets: envSecrets(),
  policy: {
    approveWrite: () => ({ decision: 'ask', reason: 'A person must approve each write.' }),
    filterQuery: async (_query, caller) => ({ connections: await connectionsOf(caller) }),
  },
  publicUrl: 'http://localhost:3000',
  authenticate: async request => {
    const user = await userOfSession(request)
    return user ? { tenant: user.orgId, userId: user.id } : null
  },
  canManageConnections: caller => isAdmin(caller),
})
console.log(`Biscuit at ${box.url}`)

process.once('SIGTERM', () => void box.stop())
process.once('SIGINT', () => void box.stop())

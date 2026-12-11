// shared.ts: the runtime. The web process and the worker both import it.
import pg from 'pg'
import { createBiscuit, type Policy } from '@biscuit-ts/core'
import { pgDb, postgresStore } from '@biscuit-ts/store'
import { envSecrets } from '@biscuit-ts/server'
import { github } from '@biscuit-ts/github'
import { slack } from '@biscuit-ts/slack'
import { connectionsOf } from '../host-app.ts'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export const store = postgresStore({
  db: pgDb(pool),
  // 32 random bytes, as base64 or hex: `openssl rand -base64 32`.
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
})

// The policy belongs to your app. Biscuit ships no rule of its own.
export const policy: Policy = {
  // Biscuit calls this before each action that is not a read.
  approveWrite: ({ action }) => {
    if (action.risk === 'write') return { decision: 'run' }
    if (action.risk === 'public') return { decision: 'ask', reason: 'Other people see this.' }
    return { decision: 'refuse', reason: 'An agent does not delete.' }
  },
  // Biscuit calls this before each query of the mirror.
  filterQuery: async (_query, caller) => ({ connections: await connectionsOf(caller) }),
}

export const biscuit = createBiscuit({
  connectors: [github, slack],
  store,
  // Reads BISCUIT_GITHUB_CLIENT_ID, BISCUIT_SLACK_SIGNING_SECRET and so on.
  secrets: envSecrets(),
  // Signs the OAuth `state`. 16 characters or more.
  stateSecret: process.env.BISCUIT_STATE_SECRET!,
  policy,
})

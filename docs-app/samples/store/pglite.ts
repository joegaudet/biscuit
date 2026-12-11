// The same store on PGlite, for tests and development. No server is necessary.
import { PGlite } from '@electric-sql/pglite'
import { pgliteDb, postgresStore } from '@biscuit-ts/store'

export const store = postgresStore({
  db: pgliteDb(new PGlite('./.biscuit-data')), // no argument: in memory
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
})
await store.migrate()

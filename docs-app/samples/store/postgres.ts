// The Postgres store, on a `pg` Pool.
import pg from 'pg'
import { pgDb, postgresStore } from '@biscuit-ts/store'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export const store = postgresStore({
  db: pgDb(pool), // a shared Pool stays open on store.close(); pass { ownsPool: true } to end it
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
  schema: 'biscuit', // the default
})

// Makes the schema and the tables. Call it at each start: a second call changes nothing.
await store.migrate()

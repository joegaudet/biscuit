// The databases that the tests run against. `BISCUIT_TEST_BACKEND` selects them:
// `pglite` (default), `postgres` (a real server, see global-setup.ts) or `all`.
import { randomBytes } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import pg from 'pg'
import { inject } from 'vitest'
import { pgDb, pgliteDb, postgresStore } from '../../src/index.js'
import type { Db, PostgresStore, PostgresStoreOptions } from '../../src/index.js'

/** The role of the app in the row level security tests: no superuser, not the table owner. */
export const APP_ROLE = 'biscuit_test_app'
export const KEY = randomBytes(32).toString('base64')

export interface Backend {
  readonly name: 'pglite' | 'postgres'
  /** `true` when the server has the pgvector extension. */
  readonly vector: boolean
  /** The database as the owner of the tables (a superuser). */
  readonly db: Db
  /** The same database as `APP_ROLE`. */
  readonly appDb: Db
  close(): Promise<void>
}

export interface BackendSpec {
  readonly name: Backend['name']
  /** Set when the backend cannot run: the reason. */
  readonly skip?: string
  open(options?: { vector?: boolean }): Promise<Backend>
}

async function openPglite(options: { vector?: boolean } = {}): Promise<Backend> {
  const withVector = options.vector !== false
  const pglite = new PGlite(withVector ? { extensions: { vector } } : {})
  await pglite.waitReady
  await pglite.query(`create role ${APP_ROLE} nologin`)
  // PGlite has one connection. The app role is set for each transaction, so the owner and
  // the app can share it. This is also a `Db` that is not one of the two adapters.
  const scoped = (target: { query: PGlite['query'] }): Db => {
    const tx: Db = {
      query: async (text, params) => ({
        rows: (await target.query(text, [...(params ?? [])])).rows as never[],
      }),
      transaction: work => work(tx),
    }
    return tx
  }
  const asApp = <T>(work: (tx: Db) => Promise<T>) =>
    pglite.transaction(async tx => {
      await tx.query(`set local role ${APP_ROLE}`)
      return work(scoped(tx as never))
    }) as Promise<T>
  return {
    name: 'pglite',
    vector: withVector,
    db: pgliteDb(pglite),
    appDb: { query: (text, params) => asApp(tx => tx.query(text, params)), transaction: asApp },
    close: () => pglite.close(),
  }
}

async function openPostgres(url: string): Promise<Backend> {
  const pool = new pg.Pool({ connectionString: url, max: 8 })
  await pool.query(
    `do $$ begin create role ${APP_ROLE} login; exception when duplicate_object then null; end $$`,
  )
  const appUrl = new URL(url)
  appUrl.username = APP_ROLE
  appUrl.password = ''
  const appPool = new pg.Pool({ connectionString: appUrl.toString(), max: 8 })
  const { rows } = await pool.query(`select 1 from pg_available_extensions where name = 'vector'`)
  return {
    name: 'postgres',
    vector: rows.length > 0,
    db: pgDb(pool),
    appDb: pgDb(appPool),
    async close() {
      await appPool.end()
      await pool.end()
    },
  }
}

/** The backends that this run asked for. */
export function backends(): BackendSpec[] {
  const wanted = process.env.BISCUIT_TEST_BACKEND ?? 'pglite'
  const specs: BackendSpec[] = []
  if (wanted === 'pglite' || wanted === 'all') specs.push({ name: 'pglite', open: openPglite })
  if (wanted === 'postgres' || wanted === 'all') {
    const url = inject('postgresUrl')
    specs.push({
      name: 'postgres',
      ...(url === '' ? { skip: inject('postgresSkip') || 'no PostgreSQL' } : {}),
      open: () => openPostgres(url),
    })
  }
  if (specs.length === 0)
    throw new Error('BISCUIT_TEST_BACKEND must be `pglite`, `postgres` or `all`.')
  return specs
}

let schemas = 0
/** A schema name that no other test file uses on a shared server. */
export const newSchema = () => `bt_${process.pid}_${++schemas}`

export const dropSchema = (backend: Backend, schema: string) =>
  backend.db.query(`drop schema if exists "${schema}" cascade`)

/** Lets `APP_ROLE` use the tables of a schema, as a host app does for its own role. */
export async function grantApp(backend: Backend, schema: string): Promise<void> {
  await backend.db.query(`grant usage on schema "${schema}" to ${APP_ROLE}`)
  await backend.db.query(
    `grant select, insert, update, delete on all tables in schema "${schema}" to ${APP_ROLE}`,
  )
}

/** A migrated store in a new schema, as the owner. */
export async function ownerStore(
  backend: Backend,
  options: Partial<PostgresStoreOptions> = {},
): Promise<{ store: PostgresStore; schema: string }> {
  const schema = options.schema ?? newSchema()
  const store = postgresStore({ db: backend.db, encryptionKey: KEY, ...options, schema })
  await store.migrate()
  return { store, schema }
}

/** A store with row level security, that runs as `APP_ROLE`. The owner migrates it first. */
export async function rlsStore(
  backend: Backend,
  options: Partial<PostgresStoreOptions> = {},
): Promise<{ store: PostgresStore; schema: string }> {
  const { schema } = await ownerStore(backend, { ...options, rowLevelSecurity: true })
  await grantApp(backend, schema)
  const store = postgresStore({
    db: backend.appDb,
    encryptionKey: KEY,
    ...options,
    schema,
    rowLevelSecurity: true,
  })
  return { store, schema }
}

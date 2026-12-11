// The database of the store: a tiny interface, with adapters for `pg` and for PGlite.
// The package imports neither driver. Each adapter takes the object that the host app made, so
// the host app can share one Pool with its own tables.

export type Row = Record<string, unknown>

export interface Db {
  query<R extends object = Row>(text: string, params?: readonly unknown[]): Promise<{ rows: R[] }>
  /** Runs `work` in one transaction, on one connection. A throw rolls it back. */
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>
  /** Closes the pool or the database, when the adapter owns it. */
  close?(): Promise<void>
}

interface Queryable {
  // `any`: `pg` and PGlite each have their own overloads and row types for `query`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(text: string, params?: any[]): Promise<{ rows: any[] }>
}

/** The parts of a `pg.PoolClient` that the adapter uses. */
export interface PgClientLike extends Queryable {
  release(error?: Error | boolean): void
}

/** The parts of a `pg.Pool` (or a `Pool` of `@neondatabase/serverless`) that the adapter uses. */
export interface PgPoolLike extends Queryable {
  connect(): Promise<PgClientLike>
  end?(): Promise<void>
}

/** The parts of a PGlite database (or a PGlite transaction) that the adapter uses. */
export interface PgliteLike extends Queryable {
  // `any`: the transaction object of PGlite has more methods than `query`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  transaction<T>(work: (tx: any) => Promise<T>): Promise<T | undefined>
  close?(): Promise<void>
}

const run = async <R>(target: Queryable, text: string, params: readonly unknown[] = []) => ({
  rows: (await target.query(text, [...params])).rows as R[],
})

/** A transaction inside a transaction joins the outer one. */
function txDb(target: Queryable): Db {
  const tx: Db = {
    query: (text, params) => run(target, text, params),
    transaction: work => work(tx),
  }
  return tx
}

export interface PgDbOptions {
  /** `true`: `close()` ends the pool. Default `false`, because the host app can share the pool. */
  readonly ownsPool?: boolean
}

/** A `Db` on a `pg.Pool`. The store takes a client from the pool for each transaction. */
export function pgDb(pool: PgPoolLike, options: PgDbOptions = {}): Db {
  return {
    query: (text, params) => run(pool, text, params),
    async transaction(work) {
      const client = await pool.connect()
      let broken: Error | undefined
      try {
        await client.query('begin')
        const result = await work(txDb(client))
        await client.query('commit')
        return result
      } catch (error) {
        try {
          await client.query('rollback')
        } catch (rollbackError) {
          // The connection is bad: tell the pool to drop it.
          broken = rollbackError instanceof Error ? rollbackError : new Error('rollback failed')
        }
        throw error
      } finally {
        client.release(broken)
      }
    },
    async close() {
      if (options.ownsPool) await pool.end?.()
    },
  }
}

export interface PgliteDbOptions {
  /** `true`: `close()` closes the database. Default `false`. */
  readonly ownsDatabase?: boolean
}

/** A `Db` on a PGlite database. Tests and development need no server. */
export function pgliteDb(pglite: PgliteLike, options: PgliteDbOptions = {}): Db {
  return {
    query: (text, params) => run(pglite, text, params),
    async transaction(work) {
      return (await pglite.transaction(tx => work(txDb(tx as Queryable)))) as Awaited<
        ReturnType<typeof work>
      >
    },
    async close() {
      if (options.ownsDatabase) await pglite.close?.()
    },
  }
}

# @biscuit-ts/store

The Postgres store of Biscuit. It implements the `Store` contract of `@biscuit-ts/core`:
connections, sealed credentials, the mirror, links, search, sync state, webhook deliveries and
approvals.

It needs no database driver of its own. You give it a `pg` Pool or a PGlite database.

## Set up

With `pg`:

```ts
import pg from 'pg'
import { pgDb, postgresStore } from '@biscuit-ts/store'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const store = postgresStore({
  db: pgDb(pool),
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
})
await store.migrate()
```

The host app can share its own Pool. `store.close()` leaves a shared Pool open. Pass
`pgDb(pool, { ownsPool: true })` when the store must end it.

With PGlite, for tests and development. No server is necessary:

```ts
import { PGlite } from '@electric-sql/pglite'
import { pgliteDb, postgresStore } from '@biscuit-ts/store'

const store = postgresStore({
  db: pgliteDb(new PGlite('./.biscuit-data')), // no argument: in memory
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
})
await store.migrate()
```

Another driver works too. Write a `Db`:

```ts
interface Db {
  query(text: string, params?: readonly unknown[]): Promise<{ rows: object[] }>
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T> // one connection, rollback on a throw
  close?(): Promise<void>
}
```

### Options

| Option                                                     | Default   | Use                                                               |
| ---------------------------------------------------------- | --------- | ----------------------------------------------------------------- |
| `db`                                                       |           | The database.                                                     |
| `encryptionKey`                                            |           | The key of the token store. See "Encryption key".                 |
| `schema`                                                   | `biscuit` | The Postgres schema of the tables.                                |
| `rowLevelSecurity`                                         | `false`   | See "Row level security".                                         |
| `embed`, `embeddingDimensions`, `semantic`, `onEmbedError` |           | See "Semantic search".                                            |
| `language`                                                 | `english` | The text search configuration. Set it before the first `migrate`. |
| `deliveryTtlMs`                                            | 7 days    | The store forgets a delivery id after this time.                  |

## Migrations

`await store.migrate()` makes the schema and the tables. Call it at each start. The migrations
are in the code of the package. No external tool is necessary.

- `biscuit_migrations` records the name of each migration that ran.
- `migrate` runs in one transaction, under an advisory lock. Two processes can call it together.
- A second call changes nothing.

The role that calls `migrate` must be able to create a schema. The role of the app needs only
`select`, `insert`, `update` and `delete` on the tables.

## Schema

All tables are in one schema (`biscuit`). Each table with data of a tenant has a `tenant` column.

| Table                | Contents                                                                                              | Key                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `connections`        | One OAuth grant or app install: tenant, connector, kind, user, account, status, scopes, `meta` jsonb. | `id`                                           |
| `credentials`        | The sealed tokens of a connection: `sealed` bytea, `key_id`.                                          | `connection_id`                                |
| `records`            | The mirror. One row for each record of each connection.                                               | `(tenant, connection_id, connector, type, id)` |
| `links`              | A link from one record to another: `relation`, `source`.                                              | all columns                                    |
| `sync_state`         | The cursor and the phase of each sync resource of a connection.                                       | `(connection_id, resource)`                    |
| `deliveries`         | The delivery ids of webhooks that the server has seen. No tenant.                                     | `(connector, delivery_id)`                     |
| `leases`             | One row for each held lease: the owner token and the expiry. No tenant.                               | `key`                                          |
| `approvals`          | The writes that wait for a person, and their result.                                                  | `(tenant, id)`                                 |
| `embeddings`         | One vector for each record. Only with semantic search.                                                | as `records`                                   |
| `biscuit_migrations` | The migrations that ran.                                                                              | `name`                                         |

Columns of `records`: `data` jsonb (the native record), `shared` jsonb and `shared_type` (the
shared type), `url`, `title`, `text`, `scope`, `updated_at`, `synced_at`, `deleted`. Two columns
are generated:

- `search`: a `tsvector` of the title (weight A) and the text (weight B).
- `sort_at`: `updated_at`, or `synced_at` for a record with no time. Paging uses it.

Indexes of `records`: `(tenant, connector, type, sort_at)`, `(tenant, sort_at)`,
`(tenant, shared_type, sort_at)`, `(tenant, connector, scope)`, GIN on `search`, GIN
`jsonb_path_ops` on `data` and on `shared`.

A connection id is unique in the whole database, because `getCredentials` and the sync state
methods get no tenant. The store reads the tenant of the connection first, then filters by it.

When a connection goes, its credentials, records, embeddings and sync state go with it.

## The mirror

`applyChanges(connection, changes)` writes a batch in one transaction.

- An upsert with the same content writes nothing. The result holds only the refs that changed.
- A delete keeps the row as a tombstone (`deleted = true`) and removes the links of the record.
  `getRecord` and `query` do not return a tombstone.
- The store ignores a `refetch` change. The runtime resolves it first.
- The last change of a record in one batch wins.

`query(tenant, query, visibility)`:

| Field               | SQL                                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `connectors`, `ids` | `= any(...)`                                                                                                                                   |
| `type`              | `type`, or `shared_type` with `shared: true`                                                                                                   |
| `where`             | A scalar: `data @> {...}` (served by the GIN index). An array or an object: equality at the path. With `shared: true`, the column is `shared`. |
| `linkedTo`          | A link from or to the record.                                                                                                                  |
| `updatedSince`      | `sort_at >= ...`                                                                                                                               |
| `search`            | `websearch_to_tsquery`, ranked with `ts_rank`. The score is 0 to 1.                                                                            |
| `order`             | `updated-desc` (default), `updated-asc`, `relevance` (default with `search`).                                                                  |
| `limit`             | Default 50. Maximum 500.                                                                                                                       |
| `cursor`            | A keyset cursor: the sort keys of the last row. It belongs to one query and one order.                                                         |

Each value is a parameter. No value of a query becomes SQL text.

`visibility.connections` and `visibility.scopes` are conditions of the same statement. With
`scopes`, a connector that the object does not name is not visible.

## Tenants

Each method needs a tenant, or reads it from the connection. An empty tenant throws
`StoreError` with the code `TENANT_REQUIRED`. Each statement on a tenant table has a `tenant`
condition.

Three reads cross tenants on purpose: `findConnections` (a webhook names an account, not a
tenant), the lookup of the tenant of a connection id, and the row list of
`reencryptCredentials`.

### Row level security

This option is a second barrier in the database. It is off by default.

```ts
const store = postgresStore({ db, encryptionKey, rowLevelSecurity: true })
await store.migrate() // as the owner of the tables
```

- `migrate` enables and forces row level security on each tenant table.
- A statement sees a row only when the setting `biscuit.tenant` is the tenant of the row.
- The store runs each call in a transaction and sets `biscuit.tenant` for that transaction only.
  A shared Pool and a pooler in transaction mode are safe.
- For the three reads that cross tenants, the store sets `biscuit.system` to `on`. This lets a
  `SELECT` read each tenant. It never allows a write.

Rules:

- Connect the app with a role that is not a superuser. Postgres applies no policy to a superuser
  or to a role with `BYPASSRLS`.
- Keep the option the same in each process. A store without the option reads no row from a
  database that has the policies.
- To turn it off, run `alter table biscuit.<table> disable row level security` for each table.

The policies protect against a bug that forgets a tenant filter. They do not protect against a
person who can run SQL as the role of the app, because that person can set `biscuit.tenant`.

## Encryption key

The store seals the credentials of each connection with AES-256-GCM. The database holds no
plaintext token.

Make a key of 32 random bytes:

```bash
openssl rand -base64 32
```

Pass it as base64 or as hex. Keep it in your secret store (a Till reference in the Biscuit
plan), not in the database. The store refuses a key that is short or that has a pattern.

Each write uses a new random nonce. The sealed bytes start with a version and a key id, so the
store knows which key sealed a row. The bytes are bound to their tenant and connection: sealed
bytes that someone copies to another row do not open.

### Rotate the key

1. Make a new key. Deploy `encryptionKey: { current: newKey, previous: [oldKey] }`.
   New writes use the new key. Old rows still open.
2. Run `await store.reencryptCredentials()`. It seals each old row again and returns the count.
3. When it returns 0, deploy `encryptionKey: newKey`.

`sealCredentials(credentials, key, aad?)` and `openCredentials(sealed, key, aad?)` are exported
for other code that must seal a `Credentials` object in the same way. `openCredentials` throws
`StoreError` (`CREDENTIALS_SEALED`) for a wrong key or for changed bytes.

## Semantic search

Without more setup, `search` is full-text search. To add vector search:

1. Install the [pgvector](https://github.com/pgvector/pgvector) extension on the server. For
   PGlite, pass the extension of `@electric-sql/pglite-pgvector` to the `PGlite` constructor.
2. Give the store an `embed` function. It gets texts and returns one vector for each text.
3. Run `store.migrate()` again. It runs `create extension if not exists vector` and makes the
   `embeddings` table.

```ts
const store = postgresStore({
  db,
  encryptionKey,
  embed: async texts =>
    (await embeddings.create({ model, input: texts })).data.map(d => d.embedding),
  embeddingDimensions: 1536, // optional: makes an HNSW index
})
await store.migrate()
await store.semanticSearch() // true when the vector search is on
```

- `applyChanges` embeds each changed record after its transaction commits.
- A search embeds the query. The result holds the text matches and the nearest records by cosine
  distance (`semantic.candidates`, default 100). The score is a blend:
  `(1 - weight) * text rank + weight * similarity`, with `semantic.weight` 0.5 by default.
- Set `semantic.minSimilarity` for your model. With the default 0, each near record with a
  similarity above 0 is a match.
- The filters of the query, the tenant and the visibility bind the vector matches too.
- `store.embedPending(tenant, limit)` embeds records that have no current vector. Use it after
  you turn the option on, and after an `embed` failure.

The store degrades cleanly. Without `embed`, without the extension, or when `embed` throws, the
search is full-text only. An `embed` error goes to `onEmbedError` and never fails a write or a
query.

The text of a record goes to your `embed` function. Do not send it to a service that must not
see the mirrored data.

## Deliveries and approvals

`claimDelivery(connector, id)` is one `insert ... on conflict do nothing`. It returns `true`
for the first claim only, also when two processes claim together. `releaseDelivery` forgets a
claim. `purgeDeliveries()` deletes ids older than `deliveryTtlMs`; the store also calls it after
each 500 claims.

`updateApproval` changes the state with a compare-and-set in one statement:

| To                     | From                                        |
| ---------------------- | ------------------------------------------- |
| `approved`, `rejected` | `pending`                                   |
| `expired`              | `pending` (a second expire changes nothing) |
| `failed`               | `pending`, `approved`                       |

Any other change of state throws `StoreError` with the code `APPROVAL_STATE`. Of two approves at
one time, one wins and one throws. A patch without `state` (for example `{ result }`) always
applies. A patch cannot change the id, the tenant, the action, the input or the caller.

## Leases

`lease(key, ttlMs)` gives a job to one process. The worker uses it so one worker runs a sync
resource. It returns a `Lease`, or `undefined` while another holder has the key.

```ts
const lease = await store.lease('sync:conn-1:issues', 60_000)
if (lease) {
  try {
    // … do the work. In a long job, call `await lease.renew()` and stop when it is `false`.
  } finally {
    await lease.release()
  }
}
```

- The table `leases` holds one row for each key: an owner token and `expires_at`. The migration
  `002_leases` adds it.
- The expiry uses the clock of the database (`clock_timestamp()`). The clocks of the processes
  do not matter.
- Acquire is one statement: `insert ... on conflict (key) do update ... where expires_at <=
clock_timestamp()`. It inserts a free key or takes over an expired row. Of two calls at one
  time, one wins.
- `renew(ttlMs?)` and `release()` check the token. A holder whose lease expired gets `false`
  from `renew`, also when no other holder took it yet. Its `release` changes nothing.
- A lease protects a job only for its ttl. A holder that stops for longer than the ttl can
  overlap with the next holder. Renew well before the expiry, and stop the work when `renew`
  returns `false`.
- `purgeDeliveries` also deletes lease rows that expired more than a day ago.

`listSyncableConnections({ limit?, cursor? })` returns the connections of each tenant whose
status is not `removed`, by id, 100 for each page (500 at most). It crosses tenants on purpose,
like `findConnections`. Use it in server code only.

## Errors

The store throws `StoreError` with a `code`: `TENANT_REQUIRED`, `NOT_FOUND`, `CONFLICT`,
`APPROVAL_STATE`, `ENCRYPTION_KEY`, `CREDENTIALS_SEALED` or `INVALID`. No message holds a token
or a key.

## Conformance suite

`@biscuit-ts/store/conformance` exports the tests of the `Store` contract. Another store can run
them. The suite uses only the contract and needs `vitest`.

```ts
import { storeConformance } from '@biscuit-ts/store/conformance'

storeConformance('memory', () => memoryStore())
// A store that decides an open point of the contract in another way can skip that check:
storeConformance('memory', () => memoryStore())
```

`makeStore` runs before each test and must return an empty store. The checks that you can skip:
`empty-tenant-throws`, `scopes-fail-closed`, `approval-compare-and-set`, `search-ranking`.

## Tests

```bash
pnpm --filter @biscuit-ts/store test                              # PGlite
BISCUIT_TEST_BACKEND=postgres pnpm --filter @biscuit-ts/store test  # a real PostgreSQL
BISCUIT_TEST_BACKEND=all pnpm --filter @biscuit-ts/store test       # both
```

For `postgres`, the tests start a throwaway cluster from the local binaries
(`/usr/lib/postgresql/*/bin`, or `BISCUIT_TEST_PG_BIN`) on a free port. As root, they run it as
the `postgres` user. Set `BISCUIT_TEST_DATABASE_URL` to use your own server instead; the URL
must be of a superuser, because the tests create a role. When no server can start, the tests
print the reason and skip.

# @biscuit-ts/worker

The worker process of Biscuit. It fills the mirror and keeps it current.

- **Backfill.** It reads each sync resource of a new connection from the start, page by page.
- **Polling.** After the backfill, it reads each resource again every `pollSeconds`.
- **Refetch.** Each page goes through `biscuit.apply`, which reads `refetch` changes again.
- **Sync status.** `status(connectionId)` gives the data of the sync status panel.
- **Lifecycle.** A Switchyard machine owns the status of each connection.

```bash
npm install @biscuit-ts/worker @biscuit-ts/core
```

## Two processes, one store

The web process and the worker share one Postgres store. They share nothing else.

`shared.ts`, used by each process:

```ts
import pg from 'pg'
import { createBiscuit } from '@biscuit-ts/core'
import { pgDb, postgresStore } from '@biscuit-ts/store'
import { envSecrets } from '@biscuit-ts/server'
import { github } from '@biscuit-ts/github'
import { slack } from '@biscuit-ts/slack'

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
export const store = postgresStore({
  db: pgDb(pool),
  encryptionKey: process.env.BISCUIT_ENCRYPTION_KEY!,
})

export const biscuit = createBiscuit({
  connectors: [github, slack],
  store,
  secrets: envSecrets(),
  stateSecret: process.env.BISCUIT_STATE_SECRET!,
  policy: myPolicy, // the host app owns it
})
```

`web.ts`, the web process (OAuth, webhooks, API, MCP):

```ts
import { createServer } from 'node:http'
import { createHandler } from '@biscuit-ts/server'
import { nodeListener } from '@biscuit-ts/server/node'
import { biscuit, store } from './shared.js'

await store.migrate()
const handler = createHandler(biscuit, {
  publicUrl: 'https://app.example.com',
  authenticate: request => callerOf(request),
})
createServer(nodeListener(handler)).listen(3000)
```

`worker.ts`, the worker process:

```ts
import { createWorker } from '@biscuit-ts/worker'
import { biscuit, pool } from './shared.js'

export async function main(): Promise<void> {
  const worker = createWorker(biscuit, {
    // No `tenants`: the Postgres store lists each connection that is not removed.
    logger: console,
  })
  worker.on('error', event => metrics.count('biscuit.sync.error', event))
  worker.start()

  const shutdown = async (): Promise<void> => {
    await worker.stop() // waits for each page in flight and for its cursor
    await pool.end()
  }
  process.once('SIGTERM', () => void shutdown())
  process.once('SIGINT', () => void shutdown())
}

await main()
```

You can start more than one worker process. See "The lease".

### A host with no long-lived process

Call `runOnce` from a cron function. Give it less time than the function has.

```ts
export async function cron(): Promise<Response> {
  const summary = await worker.runOnce({ budgetMs: 50_000 })
  return Response.json(summary)
}
```

## API

### `createWorker(biscuit, options)`

```ts
const worker = createWorker(biscuit, { tenants: ['acme'] })

worker.start() // the long-lived loop
await worker.stop() // graceful
await worker.runOnce({ budgetMs, connectionIds }) // one bounded run
await worker.status(connectionId) // for the sync status panel
const off = worker.on('page', event => {}) // 'page' | 'error' | 'rate-limit' | 'status-change' | 'idle'
```

| Option                | Default | Use                                                                           |
| --------------------- | ------- | ----------------------------------------------------------------------------- |
| `tenants`             |         | The tenants to sync: a list, or a function that runs on each pass. Optional.  |
| `connections`         |         | Instead of `tenants`: a function that returns the connections to sync.        |
| `concurrency`         | `4`     | Pulls that run at one time in this process.                                   |
| `perConnection`       | `1`     | Pulls of one connection that run at one time in this process.                 |
| `slicePages`          | `20`    | One turn of a resource reads this many pages at most.                         |
| `sliceMs`             | `10000` | One turn of a resource starts no page after this time.                        |
| `defaultPollSeconds`  | `300`   | For a resource with no `pollSeconds`.                                         |
| `backoff`             |         | `{ baseMs: 5000, factor: 2, maxMs: 900000 }`.                                 |
| `degradedAfter`       | `3`     | Failures in a row that make the connection `degraded`.                        |
| `rateLimitFallbackMs` | `60000` | The wait for a rate limit with no reset time.                                 |
| `idleMs`              | `5000`  | The loop looks for new connections and new work this often at least.          |
| `retryMs`             | `1000`  | The loop waits this long when another worker has the lease of due work.       |
| `lease`               |         | A lease of your own. See "The lease".                                         |
| `leaseMs`             | `60000` | The time to live of the default lease.                                        |
| `estimateTotal`       |         | `(connection, resource) => number`: lets `status()` give a percent.           |
| `logger`              | none    | `{ debug?, info?, warn?, error? }`, each `(message, fields)`. `console` fits. |
| `now`, `sleep`        | real    | For tests.                                                                    |

### What a run does

The worker syncs each connection whose status is `backfill`, `live` or `degraded`. It skips
`connecting`, `needs-reauth` and `removed`.

For each sync resource of the connector, the worker reads the `SyncState` of the store:

1. With no state, the backfill starts. The worker calls `pull(context, undefined)`.
2. The worker sends the changes of the page through `biscuit.apply(connection, changes)`.
3. The worker stores the cursor of the page in `SyncState`. It does this after each page.
4. `done: true` ends the pass. The phase becomes `poll`. The cursor becomes `nextPoll`. With no
   `nextPoll`, the last cursor stays.
5. `nextRunAt` becomes now plus `pollSeconds`. The next poll starts there.

A crash loses one page at most, and only its cursor. The next run reads that page again. The
changes are upserts, so the mirror stays correct.

A page with `done: false` and no cursor is an error. It cannot become a loop.

### Scheduling and fairness

A resource is due when `SyncState.nextRunAt` is not in the future. One pass gives each due
resource one turn. A turn reads `slicePages` pages at most and stops after `sliceMs`.

The order of a pass takes one turn of each tenant in rotation. Inside a tenant, it takes one turn
of each connection in rotation. So a large backfill gets one bounded turn, and then the polls of
the other connections run.

`concurrency` bounds the pulls of the process. One (connection, resource) never has two pulls.

`runOnce()` with no budget runs one pass. `runOnce({ budgetMs })` runs passes until nothing is
due or the time is over. The worker checks the budget before each page. A page in flight
finishes, so a run can pass the budget by one page.

`RunSummary` has `passes`, `runs`, `pages`, `changes`, `errors`, `rateLimited`, `skipped`, `due`,
`budgetExhausted` and `nextRunAt`.

### Rate limits

The worker waits in two cases:

- A pull throws `BiscuitError('RATE_LIMITED')`. The reset time is `details.rateLimit.resetAt`.
- A response in a pull has a rate limit with `remaining: 0` and a `resetAt` (from
  `connector.rateLimit`). The worker keeps the page, then waits.

The worker sets `nextRunAt` to the reset time. `status()` shows `rateLimitedUntil` and
`rateLimitWaitMs`. A rate limit is not a failure and does not degrade the connection.

In one process, each resource of the connection waits for the same reset. A second worker
process learns the limit when it meets it.

### Failures

Another error counts as a failure. The wait is `baseMs × factor^(failures − 1)`, capped at
`maxMs`. `SyncState.error` gets the text `failed 3 times: <message>`.

The worker cuts each credential value of the connection out of the message. No token goes in
the store, an event or a log line.

After `degradedAfter` failures in a row of one resource, the connection becomes `degraded`. The
worker still retries. The next success of that resource brings the connection back.

`BiscuitError('NEEDS_REAUTH')` moves the connection to `needs-reauth`. The worker then stops
each resource of it. When a person connects again, the sync goes on from the stored cursor.

### `stop()`

`stop()` ends the loop. It waits for each page in flight, for its apply and for its cursor
write. No page is lost and no new page starts.

`stop({ abort: true })` also aborts the pulls in flight through `context.signal`. An aborted
page is not stored and its cursor does not move.

### `status(connectionId)`

```ts
const status = await worker.status('conn-1') // or status('conn-1', { tenant: 'acme' })
```

```jsonc
{
  "connectionId": "conn-1",
  "tenant": "acme",
  "connector": "github",
  "status": "backfill",
  "resources": [
    {
      "resource": "issues",
      "types": ["issue"],
      "phase": "backfill", // or "poll"
      "activity": "rate-limited", // not-started | backfill | polling | rate-limited | failing | stopped
      "running": false, // a pull runs in this process now
      "records": 1200,
      "pollSeconds": 300,
      "lastRunAt": "2026-12-11T10:00:00.000Z",
      "nextRunAt": "2026-12-11T10:15:00.000Z",
      "failures": 0,
      "rateLimitedUntil": "2026-12-11T10:15:00.000Z",
      "rateLimitWaitMs": 840000,
    },
  ],
  "backfill": {
    "resourcesDone": 0,
    "resourcesTotal": 1,
    "records": 1200,
    "known": false,
    "note": "The backfill finished 0 of 1 resources and read 1200 records. The service gives no total, so the percent is not known.",
  },
}
```

**The percent is usually not known.** Most services give no total count, and `SyncPage` has no
field for one. Then `backfill.known` is `false` and `backfill.percent` is absent. The counts of
resources and records are exact. Show those.

Pass `estimateTotal` when the host app knows a count (for example the issue count of a repo).
Then `percent` is records read divided by the estimate. It reaches 100 only when each backfill
is complete.

`status()` reads the store. Any process with the same options can call it, also the web process.
`running` is the one field that is local to a process.

### Events

| Event           | When                                               | Payload (besides the connection and the resource) |
| --------------- | -------------------------------------------------- | ------------------------------------------------- |
| `page`          | A page is in the mirror and its cursor is stored.  | `phase`, `changes`, `records`, `done`             |
| `error`         | A pull or an apply failed.                         | `code`, `message`, `failures`, `nextRunAt`        |
| `rate-limit`    | The worker starts a wait for a rate limit.         | `until`, `waitMs`                                 |
| `status-change` | The status of a connection changed.                | `from`, `to`, `event`, `written`                  |
| `idle`          | A pass of the `start()` loop found nothing to run. | `nextRunAt`                                       |

A listener that throws does not stop the worker.

## The lifecycle machine

```ts
import { ConnectionLifecycle, ConnectionState, lifecycleAt, nextStatus } from '@biscuit-ts/worker'
// In a browser bundle (no Node code): '@biscuit-ts/worker/lifecycle'
```

`ConnectionState` is the state enum. Each `value` is a `ConnectionStatus` of core.
`ConnectionLifecycle` is the machine. It is strict: an illegal event throws.

| Event                  | From                                         | To             |
| ---------------------- | -------------------------------------------- | -------------- |
| `connected`            | `connecting`                                 | `backfill`     |
| `connectedWithoutSync` | `connecting`                                 | `live`         |
| `backfillDone`         | `backfill`                                   | `live`         |
| `resync`               | `live`                                       | `backfill`     |
| `degrade`              | `backfill`, `live`                           | `degraded`     |
| `recover`              | `degraded`                                   | `live`         |
| `resume`               | `degraded`                                   | `backfill`     |
| `expire`               | `connecting`, `backfill`, `live`, `degraded` | `needs-reauth` |
| `reauthorize`          | `needs-reauth`                               | `live`         |
| `remove`               | each state but `removed`                     | `removed`      |

`removed` is final.

```ts
lifecycleAt('degraded').can.recover // true
nextStatus('removed', 'reauthorize') // undefined: illegal
ConnectionLifecycle.toConfig() // the chart, for a panel
initialStatus(true) // 'backfill': what core stores for a new connection with sync resources
```

Core creates a connection as `backfill` when the connector has sync resources, else as `live`.
The machine starts in `connecting` and reaches the same two states in one step.

The worker changes a status in one way only. It reads the stored status, puts the machine in
that state and sends one event. It calls `store.updateConnection` only when the machine takes
the transition. So the worker cannot write an illegal step.

The read and the write are two store calls. They are not one atomic step. Core and the web
process also write the status (`needs-reauth`, and `live` after a new grant). The machine has a
transition for each of those writes.

## The lease

Two worker processes must not run one (connection, resource) at one time. The worker takes a
lease for each turn. It has two lease providers and picks one by itself:

| The store has    | Default provider                    | Who measures the time |
| ---------------- | ----------------------------------- | --------------------- |
| `store.lease`    | `storeLease(store, { ttlMs })`      | The store             |
| no `store.lease` | `deliveryLease(store, { leaseMs })` | The worker clocks     |

`memoryStore` and the Postgres store of `@biscuit-ts/store` both have `store.lease`. So
`storeLease` is the default with both. Pass `lease` to use another provider.

In each case the holder reads the `SyncState` again after it gets the lease. Work that another
worker finished a moment ago does not run twice.

### The default: `storeLease`

- The key is `biscuit.worker:<connection>/<resource>`. The time to live is `leaseMs`
  (60 seconds).
- `store.lease(key, ttlMs)` gives the key to one caller. The Postgres store keeps one row for
  each key, with an owner token and an expiry. The expiry uses the clock of the database.
- The worker renews the lease in two places. A timer renews it each `leaseMs / 3` while the
  turn runs. The worker also renews it after each pull, right before it writes the page.
- A renew that returns `false` means the lease is lost. The page is dropped: nothing is stored
  and the cursor does not move. The turn ends.
- After a turn, the worker releases the lease. The next turn can start at once.

### The guarantee of `storeLease`

With one worker process: one pull at most runs for each (connection, resource). No condition.

With many worker processes on one store:

> The store never gives one key to two holders at one time, by the clock of the store. The
> clocks of the workers are not compared, so a clock difference between workers has no effect.
>
> Before a worker writes a page, the store confirms that the worker still holds the lease, and
> gives it a full `leaseMs` from that moment. So no two workers apply a page or write the
> cursor of one (connection, resource) at one time, when one apply plus one cursor write takes
> less than `leaseMs`.

The lease cannot stop a write that has started. When one apply plus one cursor write takes
longer than `leaseMs`, and the timer could not renew (the process hung, or the store gave no
answer), a second worker can take the key. Then two workers can overlap for one page. The
effect is that a page is read and applied twice, or the stored cursor moves back and pages are
read again. The changes are upserts, so no record is lost and none is wrong. The cursor never
skips a page.

Two workers can still run a **pull** of one resource at one time in one case: the first holder
lost its lease during a slow pull. Its page is dropped, so only one result is stored.

The time that a worker keeps a lease with no renew is measured in that worker only (time that
passed since its last renew). It is never compared with another clock.

### When a worker dies with the lease

Nothing must clean up. The lease of the dead worker expires in the store, `leaseMs` at most
after its last renew. Then another worker takes it over and starts at the stored cursor.

### The fallback: `deliveryLease`

A store with no `lease` method has no lock. For it, the worker builds a lease from
`store.claimDelivery`. That method is atomic: of many callers with one id, one gets `true`.

- Time is cut in windows of `leaseMs` (60 seconds). Each key has its own window edges.
- The id of a claim is `<connection>/<resource>@<window number>`, under the connector name
  `biscuit.worker-lease`. One worker at most gets each window of each key.
- The holder starts no pull and no write in the last 10 seconds of its window (the margin).
- After a turn, the holder calls `store.releaseDelivery`, so the next turn can start at once.
- A pull that ends after the lease is dropped: nothing is stored and the cursor does not move.

Its guarantee depends on the clocks of the workers:

> No two workers pull, apply or write the cursor of one (connection, resource) at one time,
> when (clock difference) + (time of one apply plus one cursor write) is less than the margin
> of 10 seconds.

When that condition breaks, two workers can overlap for one page, with the same effect as above.

When a worker dies with this lease, its claim names one window (two, near a window edge). No
other worker runs that resource until those windows end: `2 × leaseMs` at most.

A store with no `releaseDelivery` still works. Then one resource gets one turn in each window
(or in each two windows), so set `sliceMs` and `slicePages` high for a faster backfill.

To use this provider with a store that has `lease`, pass it:

```ts
import { createWorker, deliveryLease } from '@biscuit-ts/worker'

const worker = createWorker(biscuit, { lease: deliveryLease(biscuit.store) })
```

### A lease of your own

A `LeaseProvider` has one method, `acquire(key)`. A lease has `expiresAt`, `release()` and an
optional `renew()`. With `renew`, the worker calls it before it writes each page. A Postgres
advisory lock needs no clock at all:

```ts
import type { LeaseProvider } from '@biscuit-ts/worker'

// One dedicated connection for the life of the process: a session lock dies with its session.
const session = await pool.connect()

const lease: LeaseProvider = {
  async acquire(key) {
    const { rows } = await session.query(
      'select pg_try_advisory_lock(hashtextextended($1, 0)) as locked',
      [`biscuit:${key}`],
    )
    if (!rows[0].locked) return undefined
    return {
      expiresAt: Number.POSITIVE_INFINITY,
      release: async () => {
        await session.query('select pg_advisory_unlock(hashtextextended($1, 0))', [
          `biscuit:${key}`,
        ])
      },
    }
  },
}

const worker = createWorker(biscuit, { tenants, lease })
```

With this lease, Postgres gives the exclusion. When the worker dies, its session ends and
Postgres frees each lock at once. This example is a sketch: no test of this package runs it.

## Limits of this version

- With a store that has no `listSyncableConnections`, the worker needs `tenants` or
  `connections`. With neither, it syncs nothing.
- With no `tenants` and no `connections`, each pass reads the whole connection list of the store.
- Each pass reads the sync states of each connection. That is one query for each connection.
- The failure count and the rate-limit wait live in the text of `SyncState.error`.
- The link pass runs inside `biscuit.apply`. The worker has no link pass of its own.
- The worker has no webhook queue. The web process applies webhook events directly.

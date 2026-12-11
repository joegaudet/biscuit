// A synthetic connector with two sync resources, and a clock that tests move by hand.
// Nothing here is a recorded response: the "service" is an array of records in memory.
import { createBiscuit, defineConnector, memoryStore } from '@biscuit-ts/core'
import type {
  Biscuit,
  Change,
  Connection,
  Connector,
  Credentials,
  RateLimit,
  Store,
  SyncContext,
  SyncPage,
} from '@biscuit-ts/core'
import { createWorker } from '../src/index.js'
import type { Worker, WorkerOptions } from '../src/index.js'

export const TOKEN = 'token-secret-abc123'
export const START = Date.parse('2026-12-11T00:00:00.000Z')

/** Lets each pending promise and each `setImmediate` callback run. No real wait. */
export const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

export interface PullCall {
  readonly connectionId: string
  readonly resource: string
  readonly cursor: string | undefined
  readonly at: number
}

export interface Service {
  /** Records of each `<account>/<resource>`. A test pushes more to make a poll find them. */
  readonly data: Map<string, string[]>
  readonly pulls: PullCall[]
  pageSize: number
  /** Runs at the start of each pull. May throw or wait. */
  onPull?: (context: SyncContext, resource: string, cursor: string | undefined) => unknown
  rateLimit?: (response: { status: number; headers: Headers }) => RateLimit | undefined
}

export function createService(): Service {
  return { data: new Map(), pulls: [], pageSize: 10 }
}

const TYPES = { issues: 'issue', comments: 'comment' } as const

function resource(service: Service, name: 'issues' | 'comments', pollSeconds?: number) {
  return {
    name,
    types: [TYPES[name]],
    ...(pollSeconds === undefined ? {} : { pollSeconds }),
    async pull(context: SyncContext, cursor: string | undefined): Promise<SyncPage> {
      service.pulls.push({
        connectionId: context.connection.id,
        resource: name,
        cursor,
        at: Date.now(),
      })
      await service.onPull?.(context, name, cursor)
      const all = service.data.get(`${context.connection.account}/${name}`) ?? []
      const start = cursor === undefined ? 0 : Number(cursor.replace('since:', ''))
      const end = Math.min(all.length, start + service.pageSize)
      const changes: Change[] = all.slice(start, end).map(id => ({
        op: 'upsert',
        record: { connector: 'acme', type: TYPES[name], id, data: { id }, title: `${name} ${id}` },
      }))
      const done = end >= all.length
      // `issues` gives a `nextPoll`. `comments` gives none: the poll starts at the last cursor.
      return {
        changes,
        cursor: String(end),
        done,
        ...(done && name === 'issues' ? { nextPoll: `since:${end}` } : {}),
      }
    },
  }
}

export function acme(service: Service): Connector {
  return defineConnector({
    id: 'acme',
    name: 'Acme',
    baseUrl: 'https://api.acme.test',
    auth: [
      {
        type: 'token',
        kind: 'install',
        label: 'Token',
        secrets: [],
        identify: async () => ({ account: 'team-1' }),
      },
    ],
    actions: [],
    types: [
      { name: 'issue', title: 'Issue' },
      { name: 'comment', title: 'Comment' },
    ],
    sync: [resource(service, 'issues'), resource(service, 'comments', 60)],
    rateLimit: response => service.rateLimit?.(response),
  })
}

/** A connector with nothing to sync. */
export function plain(): Connector {
  return defineConnector({
    id: 'plain',
    name: 'Plain',
    baseUrl: 'https://api.plain.test',
    auth: [
      {
        type: 'token',
        kind: 'install',
        label: 'Token',
        secrets: [],
        identify: async () => ({ account: 'plain-1' }),
      },
    ],
    actions: [],
    types: [],
  })
}

export interface Harness {
  readonly service: Service
  readonly store: Store
  readonly biscuit: Biscuit
  readonly clock: { time: number }
  readonly now: () => Date
  /** Moves the clock, and lets other tasks run. */
  readonly sleep: (ms: number) => Promise<void>
  readonly sleeps: number[]
  fetch: typeof fetch
  worker(options?: Partial<WorkerOptions>): Worker
  /** A second runtime on the same store: another process. */
  biscuitAgain(): Biscuit
  connect(
    id: string,
    overrides?: Partial<Omit<Connection, 'createdAt' | 'updatedAt'>>,
    credentials?: Credentials,
  ): Promise<Connection>
  seed(account: string, resourceName: 'issues' | 'comments', count: number): void
  ids(tenant?: string): Promise<string[]>
}

export function createHarness(options: { store?: Store } = {}): Harness {
  const service = createService()
  const clock = { time: START }
  const now = (): Date => new Date(clock.time)
  const store = options.store ?? memoryStore({ now })
  const sleeps: number[] = []
  const harness: Harness = {
    service,
    store,
    clock,
    now,
    sleeps,
    fetch: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
    biscuit: undefined as unknown as Biscuit,
    async sleep(ms) {
      sleeps.push(ms)
      clock.time += ms
      await tick()
    },
    biscuitAgain() {
      return createBiscuit({
        connectors: [acme(service), plain()],
        store,
        secrets: async () => undefined,
        fetch: (...args) => harness.fetch(...args),
        mode: 'development',
        now,
      })
    },
    worker(options = {}) {
      return createWorker(harness.biscuit, {
        tenants: ['t1', 't2'],
        now,
        sleep: harness.sleep,
        ...options,
      })
    },
    connect(id, overrides = {}, credentials = { accessToken: TOKEN }) {
      return store.createConnection(
        {
          id,
          tenant: 't1',
          connector: 'acme',
          kind: 'install',
          account: `account-${id}`,
          status: 'backfill',
          scopes: [],
          meta: {},
          ...overrides,
        },
        credentials,
      )
    },
    seed(account, resourceName, count) {
      const key = `${account}/${resourceName}`
      const list = service.data.get(key) ?? []
      const from = list.length
      for (let index = 0; index < count; index += 1) list.push(`${resourceName}-${from + index}`)
      service.data.set(key, list)
    },
    async ids(tenant = 't1') {
      const out: string[] = []
      let cursor: string | undefined
      do {
        const page = await store.query(
          tenant,
          { limit: 500, ...(cursor === undefined ? {} : { cursor }) },
          {},
        )
        out.push(...page.records.map(record => record.id))
        cursor = page.cursor
      } while (cursor !== undefined)
      return out.sort()
    },
  }
  ;(harness as { biscuit: Biscuit }).biscuit = harness.biscuitAgain()
  return harness
}

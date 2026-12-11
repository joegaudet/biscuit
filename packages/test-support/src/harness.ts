// A ready runtime for one connector: memory store, test policy, secrets, a connection with
// fake credentials and the fetch of a fake service.
import { isString } from '@sindresorhus/is'
import {
  createBiscuit,
  createHttpClient,
  memoryStore,
  type Biscuit,
  type BiscuitOptions,
  type Caller,
  type Change,
  type Connection,
  type Connector,
  type Credentials,
  type Json,
  type MirrorRecord,
  type Policy,
  type RunOptions,
  type RunResult,
  type Store,
  type SyncContext,
  type SyncPage,
  type WebhookRequest,
  type WebhookResponse,
} from '@biscuit-ts/core'
import { fakeService, type FakeService, type FakeServiceOptions } from './fake-service.js'
import { allowAll } from './policy.js'
import { lowerCaseKeys } from './webhooks.js'

/** The fake access token of the default connection. It is not a real token of any service. */
export const FAKE_ACCESS_TOKEN = 'fake-access-token-7c1e5a90d3b2'
/** The fake refresh token of the default connection. */
export const FAKE_REFRESH_TOKEN = 'fake-refresh-token-48b6f0e2a9c1'
/** The access token that the fake token endpoint of the conformance suite gives on a refresh. */
export const FAKE_REFRESHED_TOKEN = 'fake-access-token-refreshed-5d9e'

export const DEFAULT_SECRETS: Readonly<Record<string, string>> = {
  clientId: 'fake-client-id',
  clientSecret: 'fake-client-secret-91f3c7',
}

export interface HarnessConnection {
  readonly connection?: Partial<Omit<Connection, 'createdAt' | 'updatedAt' | 'connector'>>
  readonly credentials?: Credentials
}

export interface HarnessOptions {
  /** A fake service that is already made. Default: a new one at the base URL of the connector. */
  readonly service?: FakeService
  /** Options for the new fake service. `baseUrl` defaults to the base URL of the connector. */
  readonly serviceOptions?: Partial<FakeServiceOptions>
  /** Adds the routes of the test to the fake service. */
  readonly routes?: (service: FakeService) => void
  /** Default `allowAll()`. Pass `null` for no policy. */
  readonly policy?: Policy | null
  /** The secrets of the connector, by name. `clientId` and `clientSecret` have fake defaults. */
  readonly secrets?: Readonly<Record<string, string>>
  readonly settings?: Readonly<Record<string, Json>>
  /** Default `tenant-1`. */
  readonly tenant?: string
  /** Default `user-1`. */
  readonly userId?: string
  /** The first connection. `false`: no connection. */
  readonly connection?: HarnessConnection['connection'] | false
  /** The credentials of the first connection. Default `{ accessToken: FAKE_ACCESS_TOKEN }`. */
  readonly credentials?: Credentials
  /** More connections, after the first. */
  readonly connections?: readonly HarnessConnection[]
  /** Other connectors in the same runtime, for links across services. */
  readonly otherConnectors?: readonly Connector[]
  readonly store?: Store
  readonly now?: () => Date
  readonly mode?: 'production' | 'development'
  /**
   * The retry settings of the HTTP clients of the runtime. Default: `sleep` does not wait, so a
   * retry in `biscuit.run` costs no time. Pass your own `sleep` to see the waits.
   */
  readonly http?: BiscuitOptions['http']
}

export interface SyncRun {
  readonly pages: readonly SyncPage[]
  /** The cursor of each page, in order. */
  readonly cursors: readonly (string | undefined)[]
  readonly changes: readonly Change[]
  /** The records of each `upsert` change. */
  readonly records: readonly MirrorRecord[]
  readonly done: boolean
}

export interface SyncOptions {
  /** Start here. Default: the start of a backfill. */
  readonly cursor?: string
  /** Stop after this number of pages. Default 200. */
  readonly maxPages?: number
  /** `false`: do not write the pages to the store. */
  readonly apply?: boolean
  /** Default: the first connection. */
  readonly connection?: Connection
}

export interface Harness {
  readonly biscuit: Biscuit
  readonly store: Store
  readonly service: FakeService
  readonly connector: Connector
  /** A caller of the tenant, with a user id. */
  readonly caller: Caller
  /** The first connection. Throws when the harness has none. */
  readonly connection: Connection
  readonly connections: readonly Connection[]
  /** The secrets that the harness gives the connector. */
  readonly secrets: Readonly<Record<string, string>>
  /**
   * A sync context of a connection. Its HTTP client does not wait before a retry. The client
   * of the runtime (`biscuit.run`) does not wait either, unless `options.http.sleep` is set.
   */
  context(connection?: Connection): SyncContext
  /** Runs an action and returns its output. Throws when the policy asks a person. */
  run<O = unknown>(name: string, input?: unknown, options?: RunOptions): Promise<O>
  /** Runs an action and returns the `RunResult`, also for a pending approval. */
  runResult<O = unknown>(name: string, input?: unknown, options?: RunOptions): Promise<RunResult<O>>
  /** Pulls a sync resource until `done` and applies each page. */
  sync(resourceName: string, options?: SyncOptions): Promise<SyncRun>
  /** Sends a webhook request to the runtime. Header names are made lower case. */
  deliver(request: {
    headers: Readonly<Record<string, string>>
    rawBody: string
    query?: Readonly<Record<string, string>>
  }): Promise<WebhookResponse>
  /** Throws when the fake service got a request with no route, or a schema check failed. */
  verify(): void
}

function baseUrlOf(connector: Connector, connection: Connection | undefined): string {
  if (isString(connector.baseUrl)) return connector.baseUrl
  if (!connection) {
    throw new Error(
      `harness: connector ${connector.id} reads its base URL from the connection. ` +
        'Pass `serviceOptions.baseUrl` or a connection.',
    )
  }
  return connector.baseUrl(connection)
}

/** Makes the harness. It is ready when the promise resolves. */
export async function harness(
  connector: Connector,
  options: HarnessOptions = {},
): Promise<Harness> {
  const tenant = options.tenant ?? 'tenant-1'
  const userId = options.userId ?? 'user-1'
  const store = options.store ?? memoryStore(options.now ? { now: options.now } : {})
  const secrets = { ...DEFAULT_SECRETS, ...options.secrets }
  const firstKind = connector.auth[0]?.kind ?? 'install'

  const specs: HarnessConnection[] = [
    ...(options.connection === false
      ? []
      : [
          {
            ...(options.connection ? { connection: options.connection } : {}),
            ...(options.credentials ? { credentials: options.credentials } : {}),
          },
        ]),
    ...(options.connections ?? []),
  ]
  const connections: Connection[] = []
  for (const [index, spec] of specs.entries()) {
    const kind = spec.connection?.kind ?? firstKind
    connections.push(
      await store.createConnection(
        {
          id: `connection-${index + 1}`,
          tenant,
          kind,
          ...(kind === 'user' ? { userId } : {}),
          account: `account-${index + 1}`,
          status: 'live',
          scopes: [],
          meta: {},
          ...spec.connection,
          connector: connector.id,
        },
        spec.credentials ?? { accessToken: FAKE_ACCESS_TOKEN },
      ),
    )
  }

  const service =
    options.service ??
    fakeService({
      ...options.serviceOptions,
      baseUrl: options.serviceOptions?.baseUrl ?? baseUrlOf(connector, connections[0]),
    })
  options.routes?.(service)

  const policy = options.policy === null ? undefined : (options.policy ?? allowAll())
  const biscuit = createBiscuit({
    // A retry of the runtime does not wait, unless the test asks for it.
    http: { sleep: async () => undefined, ...options.http },
    connectors: [connector, ...(options.otherConnectors ?? [])],
    store,
    secrets: async (id, name) => (id === connector.id ? secrets[name] : undefined),
    fetch: service.fetch,
    stateSecret: 'fake-state-secret-0123456789abcdef',
    ...(policy ? { policy } : {}),
    ...(options.settings ? { settings: { [connector.id]: options.settings } } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.mode ? { mode: options.mode } : {}),
  })
  const defined = biscuit.connectors.get(connector.id) ?? connector
  const caller: Caller = { tenant, userId }

  function first(): Connection {
    const connection = connections[0]
    if (!connection) throw new Error('harness: there is no connection.')
    return connection
  }

  function context(connection: Connection = first()): SyncContext {
    const base = biscuit.context(connection)
    return {
      ...base,
      http: createHttpClient({
        connector: defined,
        connection,
        credentials: () => biscuit.connections.credentials(connection),
        fetch: service.fetch,
        sleep: async () => undefined,
        ...options.http,
        ...(options.now ? { now: options.now } : {}),
      }),
    }
  }

  async function runResult<O>(
    name: string,
    input?: unknown,
    runOptions?: RunOptions,
  ): Promise<RunResult<O>> {
    return biscuit.run<O>(name, input, caller, runOptions)
  }

  return {
    biscuit,
    store,
    service,
    connector: defined,
    caller,
    get connection() {
      return first()
    },
    connections,
    secrets,
    context,
    runResult,
    async run<O>(name: string, input?: unknown, runOptions?: RunOptions): Promise<O> {
      const result = await runResult<O>(name, input, runOptions)
      if (result.status === 'pending') {
        throw new Error(
          `harness: ${name} waits for approval ${result.approval.id}. Use runResult().`,
        )
      }
      return result.output
    },
    async sync(resourceName, syncOptions = {}) {
      const resource = defined.sync?.find(candidate => candidate.name === resourceName)
      if (!resource) {
        throw new Error(`harness: connector ${defined.id} has no sync resource "${resourceName}".`)
      }
      const connection = syncOptions.connection ?? first()
      const syncContext = context(connection)
      const maxPages = syncOptions.maxPages ?? 200
      const pages: SyncPage[] = []
      const cursors: (string | undefined)[] = []
      let cursor = syncOptions.cursor
      let done = false
      while (!done && pages.length < maxPages) {
        const page = await resource.pull(syncContext, cursor)
        pages.push(page)
        cursors.push(page.cursor)
        if (syncOptions.apply !== false) await biscuit.apply(connection, page.changes)
        done = page.done === true
        cursor = page.cursor ?? cursor
      }
      const changes = pages.flatMap(page => page.changes)
      return {
        pages,
        cursors,
        changes,
        records: changes.flatMap(change => (change.op === 'upsert' ? [change.record] : [])),
        done,
      }
    },
    deliver(request) {
      const webhook: WebhookRequest = {
        headers: lowerCaseKeys(request.headers),
        rawBody: request.rawBody,
        query: { ...request.query },
      }
      return biscuit.webhook(defined.id, webhook)
    },
    verify() {
      service.verify()
    },
  }
}

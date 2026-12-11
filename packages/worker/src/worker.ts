// The worker of Biscuit: backfill, polling, refetch (through `biscuit.apply`) and the sync status.
import { BiscuitError, isBiscuitError } from '@biscuit-ts/core'
import type {
  Biscuit,
  Connection,
  ConnectionStatus,
  Connector,
  Credentials,
  HttpRequest,
  HttpResponse,
  RateLimit,
  SyncContext,
  SyncPage,
  SyncResource,
  SyncState,
} from '@biscuit-ts/core'
import { isFunction, isNumber, isPlainObject, isString } from '@sindresorhus/is'
import { deliveryLease, storeLease } from './lease.js'
import type { Lease, LeaseProvider } from './lease.js'
import { nextStatus } from './lifecycle.js'
import type { LifecycleEvent } from './lifecycle.js'
import { failedText, failuresOf, limitedText, readIssue, safeErrorText } from './sync-state.js'

// ───────────────────────────── Options ─────────────────────────────

export type LogFields = Readonly<Record<string, unknown>>

/** A structured logger. Each method is optional. The worker never passes a secret. */
export interface WorkerLogger {
  debug?(message: string, fields?: LogFields): void
  info?(message: string, fields?: LogFields): void
  warn?(message: string, fields?: LogFields): void
  error?(message: string, fields?: LogFields): void
}

export interface BackoffOptions {
  /** The wait after the first failure. Default 5000. */
  readonly baseMs?: number
  /** Each failure in a row multiplies the wait by this. Default 2. */
  readonly factor?: number
  /** The longest wait. Default 900000 (15 minutes). */
  readonly maxMs?: number
}

type Source<T> = T | (() => T | Promise<T>)

export interface WorkerOptions {
  /**
   * The tenants to sync. A function runs again on each pass. Optional when the store has
   * `listSyncableConnections`: with neither `tenants` nor `connections`, the worker syncs each
   * connection of the store that is not removed. A store with no such method needs one of the two.
   */
  readonly tenants?: Source<readonly string[]>
  /** Instead of `tenants`: the connections to sync, for a host app that has its own list. */
  readonly connections?: () => Promise<readonly Connection[]> | readonly Connection[]
  /** Pulls that run at one time in this process. Default 4. */
  readonly concurrency?: number
  /** Pulls of one connection that run at one time in this process. Default 1. */
  readonly perConnection?: number
  /** One turn of a resource reads this many pages at most, then the next resource runs. Default 20. */
  readonly slicePages?: number
  /** One turn of a resource starts no page after this time. Default 10000. */
  readonly sliceMs?: number
  /** For a resource with no `pollSeconds`. Default 300. */
  readonly defaultPollSeconds?: number
  readonly backoff?: BackoffOptions
  /** Failures in a row of one resource that make the connection `degraded`. Default 3. */
  readonly degradedAfter?: number
  /** The wait for a rate limit with no reset time. Default 60000. */
  readonly rateLimitFallbackMs?: number
  /** The loop of `start()` looks for new work this often at least. Default 5000. */
  readonly idleMs?: number
  /** The loop waits this long when due work could not run (another worker has the lease). Default 1000. */
  readonly retryMs?: number
  /**
   * The lease across worker processes. Default: `storeLease(biscuit.store, { ttlMs: leaseMs })`
   * when the store has `lease`, else `deliveryLease(biscuit.store, { leaseMs })`.
   */
  readonly lease?: LeaseProvider
  /** The time to live of the default lease (or the window of `deliveryLease`). Default 60000. */
  readonly leaseMs?: number
  /**
   * The count of records that a backfill will read, when the host app can know it. With it,
   * `status()` gives a percent. Without it, the percent is not known.
   */
  readonly estimateTotal?: (
    connection: Connection,
    resource: SyncResource,
  ) => Promise<number | undefined> | number | undefined
  readonly logger?: WorkerLogger
  readonly now?: () => Date
  /** Waits. Must resolve early when the signal aborts. Tests pass a fake. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export interface RunOnceOptions {
  /**
   * With a budget: runs pass after pass until nothing is due or the time is over. No page starts
   * after the budget; a page in flight finishes. Without one: one pass.
   */
  readonly budgetMs?: number
  /** Only these connections. */
  readonly connectionIds?: readonly string[]
}

export interface StopOptions {
  /** `true` aborts the pulls in flight (their pages are not stored, their cursors do not move). */
  readonly abort?: boolean
}

// ───────────────────────────── Results ─────────────────────────────

export interface RunSummary {
  readonly passes: number
  /** Turns of a resource that got the lease and ran. */
  readonly runs: number
  readonly pages: number
  /** Changes that went through `biscuit.apply`. */
  readonly changes: number
  readonly errors: number
  readonly rateLimited: number
  /** Turns that did not run: another worker had the lease, or the work was done already. */
  readonly skipped: number
  /** Resources that are still due now (an open backfill, or work the budget cut off). */
  readonly due: number
  readonly budgetExhausted: boolean
  /** The earliest time that a resource is due again, when one is known. */
  readonly nextRunAt?: string
}

export type ResourceActivity =
  'not-started' | 'backfill' | 'polling' | 'rate-limited' | 'failing' | 'stopped'

export interface ResourceSyncStatus {
  readonly resource: string
  readonly types: readonly string[]
  readonly phase: 'backfill' | 'poll'
  /** One word for a panel. `stopped`: the connection needs a new grant or is removed. */
  readonly activity: ResourceActivity
  /** `true` while this process runs a pull of the resource. Another process is not seen. */
  readonly running: boolean
  /** Changes that the resource wrote so far. */
  readonly records: number
  readonly pollSeconds: number
  readonly lastRunAt?: string
  readonly nextRunAt?: string
  /** The text of the last failure. Never a token. */
  readonly error?: string
  /** Failures in a row. */
  readonly failures: number
  /** Set while the worker waits for a rate limit of the service. */
  readonly rateLimitedUntil?: string
  readonly rateLimitWaitMs?: number
}

export interface BackfillProgress {
  readonly resourcesDone: number
  readonly resourcesTotal: number
  /** Changes written by each resource so far. */
  readonly records: number
  /** The expected count of records, when `estimateTotal` gave one for each open resource. */
  readonly total?: number
  /** 0 to 100. `undefined` when it cannot be known. */
  readonly percent?: number
  /** `false`: the service gave no total, so there is no honest percent. */
  readonly known: boolean
  /** One plain sentence for the panel. */
  readonly note: string
}

export interface ConnectionSyncStatus {
  readonly connectionId: string
  readonly tenant: string
  readonly connector: string
  readonly status: ConnectionStatus
  readonly resources: readonly ResourceSyncStatus[]
  readonly backfill: BackfillProgress
}

interface ResourceEvent {
  readonly connectionId: string
  readonly tenant: string
  readonly connector: string
  readonly resource: string
}

export interface WorkerEvents {
  /** One page is in the mirror and its cursor is stored. */
  page: ResourceEvent & {
    readonly phase: 'backfill' | 'poll'
    readonly changes: number
    readonly records: number
    readonly done: boolean
  }
  /** A pull or an apply failed. `message` holds no token. */
  error: ResourceEvent & {
    readonly code: string
    readonly message: string
    readonly failures: number
    readonly nextRunAt?: string
  }
  'rate-limit': ResourceEvent & { readonly until: string; readonly waitMs: number }
  'status-change': {
    readonly connectionId: string
    readonly tenant: string
    readonly from: ConnectionStatus
    readonly to: ConnectionStatus
    readonly event: LifecycleEvent
    /** `false`: another process wrote the status first, and the worker only saw it. */
    readonly written: boolean
  }
  /** A pass of the `start()` loop found nothing to run. */
  idle: { readonly nextRunAt?: string }
}

export interface Worker {
  /** Starts the long-lived loop. A second call does nothing. */
  start(): void
  /** Stops the loop, waits for each page in flight and for its cursor write. */
  stop(options?: StopOptions): Promise<void>
  runOnce(options?: RunOnceOptions): Promise<RunSummary>
  /** Throws `BiscuitError('NOT_FOUND')` when no tenant of the worker has the id. */
  status(connectionId: string, options?: { tenant?: string }): Promise<ConnectionSyncStatus>
  /** Returns a function that removes the listener. */
  on<E extends keyof WorkerEvents>(
    event: E,
    listener: (payload: WorkerEvents[E]) => void,
  ): () => void
}

// ───────────────────────────── Internals ─────────────────────────────

interface Task {
  readonly connection: Connection
  readonly connector: Connector
  readonly resource: SyncResource
  readonly dueAt: number
}

interface SliceResult {
  ran: boolean
  pages: number
  changes: number
  errors: number
  rateLimited: number
  /** The resource wants another turn now. */
  stillDue: boolean
  nextRunAt?: number
}

interface PassResult {
  runs: number
  pages: number
  changes: number
  errors: number
  rateLimited: number
  skipped: number
  due: number
  nextRunAt?: number
}

const SKIP_STATUSES: ReadonlySet<ConnectionStatus> = new Set([
  'removed',
  'needs-reauth',
  'connecting',
])

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve()
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

function parseTime(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const time = Date.parse(value)
  return Number.isNaN(time) ? undefined : time
}

function earliest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return Math.min(a, b)
}

function interleave<T>(lists: readonly (readonly T[])[]): T[] {
  const out: T[] = []
  const longest = Math.max(0, ...lists.map(list => list.length))
  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) {
      const item = list[index]
      if (item !== undefined) out.push(item)
    }
  }
  return out
}

function rotate<T>(list: readonly T[], by: number): T[] {
  if (list.length === 0) return []
  const start = by % list.length
  return [...list.slice(start), ...list.slice(0, start)]
}

/**
 * The fair order of one pass: one task of each tenant in turn, and inside a tenant one task of
 * each connection in turn. Each task is one bounded turn, so no tenant waits for the whole
 * backfill of another tenant.
 */
function fairOrder(tasks: readonly Task[], rotation: number): Task[] {
  const tenants = new Map<string, Map<string, Task[]>>()
  for (const task of tasks) {
    let connections = tenants.get(task.connection.tenant)
    if (!connections) tenants.set(task.connection.tenant, (connections = new Map()))
    let list = connections.get(task.connection.id)
    if (!list) connections.set(task.connection.id, (list = []))
    list.push(task)
  }
  const queues = [...tenants.values()].map(connections => {
    const lists = [...connections.values()]
    for (const list of lists) list.sort((a, b) => a.dueAt - b.dueAt)
    lists.sort((a, b) => (a[0]?.dueAt ?? 0) - (b[0]?.dueAt ?? 0))
    return interleave(lists)
  })
  return interleave(rotate(queues, rotation))
}

function rateLimitOf(error: unknown): RateLimit | undefined {
  if (!isBiscuitError(error) || !isPlainObject(error.details)) return undefined
  const limit = error.details.rateLimit
  if (!isPlainObject(limit)) return undefined
  return {
    ...(isNumber(limit.remaining) ? { remaining: limit.remaining } : {}),
    ...(isString(limit.resetAt) ? { resetAt: limit.resetAt } : {}),
  }
}

/** The lifecycle event that the sync states of a connection ask for, when there is one. */
function wantedEvent(
  status: ConnectionStatus,
  resources: readonly SyncResource[],
  states: readonly SyncState[],
  degradedAfter: number,
): LifecycleEvent | undefined {
  const byName = new Map(states.map(state => [state.resource, state]))
  const failing = resources.some(resource => failuresOf(byName.get(resource.name)) >= degradedAfter)
  const allPolling = resources.every(resource => byName.get(resource.name)?.phase === 'poll')
  if (status === 'backfill') return failing ? 'degrade' : allPolling ? 'backfillDone' : undefined
  if (status === 'live') return failing ? 'degrade' : allPolling ? undefined : 'resync'
  if (status === 'degraded') return failing ? undefined : allPolling ? 'recover' : 'resume'
  return undefined
}

// ───────────────────────────── createWorker ─────────────────────────────

export function createWorker(biscuit: Biscuit, options: WorkerOptions = {}): Worker {
  const { store } = biscuit
  const now = options.now ?? (() => new Date())
  const sleep = options.sleep ?? defaultSleep
  const logger = options.logger ?? {}
  const concurrency = Math.max(1, Math.trunc(options.concurrency ?? 4))
  const perConnection = Math.max(1, Math.trunc(options.perConnection ?? 1))
  const slicePages = Math.max(1, Math.trunc(options.slicePages ?? 20))
  const sliceMs = Math.max(0, options.sliceMs ?? 10_000)
  const defaultPollSeconds = Math.max(1, options.defaultPollSeconds ?? 300)
  const backoffBaseMs = Math.max(1, options.backoff?.baseMs ?? 5000)
  const backoffFactor = Math.max(1, options.backoff?.factor ?? 2)
  const backoffMaxMs = Math.max(backoffBaseMs, options.backoff?.maxMs ?? 900_000)
  const degradedAfter = Math.max(1, Math.trunc(options.degradedAfter ?? 3))
  const rateLimitFallbackMs = Math.max(1000, options.rateLimitFallbackMs ?? 60_000)
  const idleMs = Math.max(1, options.idleMs ?? 5000)
  const retryMs = Math.max(1, options.retryMs ?? 1000)
  const storeLeaseFn = store.lease
  const leases =
    options.lease ??
    (isFunction(storeLeaseFn)
      ? storeLease(
          { lease: (key, ttlMs) => storeLeaseFn.call(store, key, ttlMs) },
          { now, ...(options.leaseMs === undefined ? {} : { ttlMs: options.leaseMs }) },
        )
      : deliveryLease(store, {
          now,
          ...(options.leaseMs === undefined ? {} : { leaseMs: options.leaseMs }),
        }))

  const listeners = new Map<keyof WorkerEvents, Set<(payload: never) => void>>()
  /** Keys of (connection, resource) that this process runs now. */
  const running = new Set<string>()
  const controllers = new Set<AbortController>()
  const activeRuns = new Set<Promise<unknown>>()
  /** A rate limit belongs to the grant, so each resource of the connection waits for it. */
  const connectionWait = new Map<string, number>()
  const unknownConnectors = new Set<string>()
  let rotation = 0
  let stopping = false
  let loop: Promise<void> | undefined
  let wake = new AbortController()

  const keyOf = (connectionId: string, resource: string): string => `${connectionId}/${resource}`

  function emit<E extends keyof WorkerEvents>(event: E, payload: WorkerEvents[E]): void {
    for (const listener of [...(listeners.get(event) ?? [])]) {
      try {
        ;(listener as (payload: WorkerEvents[E]) => void)(payload)
      } catch (error) {
        logger.warn?.('A worker listener threw.', { event, error: safeErrorText(error) })
      }
    }
  }

  async function resolveTenants(): Promise<readonly string[]> {
    const source = options.tenants
    if (source === undefined) return []
    return isFunction(source) ? await source() : source
  }

  /** Each connection of the store that is not removed, when the store can list them. */
  async function syncableConnections(): Promise<Connection[] | undefined> {
    if (!isFunction(store.listSyncableConnections)) return undefined
    const all: Connection[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10_000; page += 1) {
      const result = await store.listSyncableConnections({
        limit: 500,
        ...(cursor === undefined ? {} : { cursor }),
      })
      all.push(...result.connections)
      cursor = result.cursor
      if (cursor === undefined) break
    }
    return all
  }

  async function listConnections(only?: readonly string[]): Promise<Connection[]> {
    let all: Connection[]
    if (options.connections) {
      all = [...(await options.connections())]
    } else if (options.tenants !== undefined) {
      all = []
      for (const tenant of await resolveTenants()) {
        all.push(...(await store.listConnections(tenant)))
      }
    } else {
      all = (await syncableConnections()) ?? []
    }
    if (!only) return all
    const wanted = new Set(only)
    return all.filter(connection => wanted.has(connection.id))
  }

  // ── lifecycle ──

  /**
   * Sends one event to the lifecycle machine, at the status that the store has now. The store
   * gets the new status only when the machine takes the transition.
   */
  async function advance(known: Connection, event: LifecycleEvent): Promise<Connection> {
    const fresh = await store.getConnection(known.tenant, known.id)
    if (!fresh) return known
    const to = nextStatus(fresh.status, event)
    if (to === undefined) {
      if (fresh.status !== known.status) {
        // Another process moved it (core writes `needs-reauth` itself). Report what we see.
        emit('status-change', {
          connectionId: fresh.id,
          tenant: fresh.tenant,
          from: known.status,
          to: fresh.status,
          event,
          written: false,
        })
      } else {
        logger.debug?.('The lifecycle refused an event.', {
          connectionId: fresh.id,
          status: fresh.status,
          event,
        })
      }
      return fresh
    }
    const updated = await store.updateConnection(fresh.tenant, fresh.id, { status: to })
    logger.info?.('The connection changed its status.', {
      connectionId: fresh.id,
      tenant: fresh.tenant,
      from: fresh.status,
      to,
      event,
    })
    emit('status-change', {
      connectionId: fresh.id,
      tenant: fresh.tenant,
      from: fresh.status,
      to,
      event,
      written: true,
    })
    return updated
  }

  /** Brings the stored status in line with the sync states of the connection. */
  async function settle(connection: Connection, connector: Connector): Promise<Connection> {
    const fresh = await store.getConnection(connection.tenant, connection.id)
    if (!fresh) return connection
    const states = await store.listSyncStates(fresh.id)
    const event = wantedEvent(fresh.status, connector.sync ?? [], states, degradedAfter)
    return event ? advance(fresh, event) : fresh
  }

  // ── one turn of one resource ──

  const pollMs = (resource: SyncResource): number =>
    Math.max(1, resource.pollSeconds ?? defaultPollSeconds) * 1000

  function backoffMs(failures: number): number {
    return Math.min(backoffBaseMs * backoffFactor ** Math.max(0, failures - 1), backoffMaxMs)
  }

  async function runSlice(task: Task, deadline: number | undefined): Promise<SliceResult> {
    const { connector, resource } = task
    const key = keyOf(task.connection.id, resource.name)
    const result: SliceResult = {
      ran: false,
      pages: 0,
      changes: 0,
      errors: 0,
      rateLimited: 0,
      stillDue: false,
    }
    if (running.has(key)) return result
    running.add(key)
    let lease: Lease | undefined
    const controller = new AbortController()
    controllers.add(controller)
    try {
      lease = await leases.acquire(key)
      if (!lease) {
        // Another worker has it. The loop looks again after `retryMs`.
        result.stillDue = true
        return result
      }
      // Read again under the lease: another worker may have done the work a moment ago.
      let connection = await store.getConnection(task.connection.tenant, task.connection.id)
      if (!connection || SKIP_STATUSES.has(connection.status)) return result
      let state: SyncState = (await store.getSyncState(connection.id, resource.name)) ?? {
        connectionId: connection.id,
        resource: resource.name,
        phase: 'backfill',
        records: 0,
      }
      const due = parseTime(state.nextRunAt)
      if (due !== undefined && due > now().getTime()) {
        result.nextRunAt = due
        return result
      }
      result.ran = true

      let observed: RateLimit | undefined
      const base = biscuit.context(connection, controller.signal)
      const context: SyncContext = {
        ...base,
        http: {
          async request<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>> {
            const response = await base.http.request<T>(request)
            const limit = connector.rateLimit?.({
              status: response.status,
              headers: response.headers,
            })
            if (limit) observed = limit
            return response
          },
        },
      }

      const started = now().getTime()
      const sliceEnd = started + sliceMs
      for (;;) {
        const time = now().getTime()
        const halted = stopping || (deadline !== undefined && time >= deadline)
        const sliceOver = result.pages >= slicePages || (result.pages > 0 && time >= sliceEnd)
        if (halted || sliceOver || time >= lease.expiresAt) {
          result.stillDue = true
          break
        }

        const before = state
        let page: SyncPage
        try {
          page = await resource.pull(context, state.cursor)
          if (!page.done && page.cursor === undefined) {
            throw new Error(
              `Resource "${resource.name}" returned a page with no cursor and done: false.`,
            )
          }
          // A lease that can renew asks the lock itself, right before the write of the page.
          const kept = lease.renew ? await lease.renew() : true
          if (!kept || now().getTime() >= lease.expiresAt) {
            // The pull took longer than the lease. Another worker may run now, so this page
            // is dropped: nothing is written, and the cursor does not move.
            logger.warn?.('A pull outlived its lease. The page is dropped.', {
              connectionId: connection.id,
              resource: resource.name,
            })
            result.stillDue = true
            break
          }
          await biscuit.apply(connection, page.changes)
        } catch (error) {
          if (controller.signal.aborted) {
            result.stillDue = true
            break
          }
          await fail(connection, state, error, observed, result)
          break
        }

        const time2 = now()
        const count = page.changes.length
        const limitedUntil = waitOf(observed, time2.getTime())
        let nextRunAt = page.done ? time2.getTime() + pollMs(resource) : time2.getTime()
        if (limitedUntil !== undefined) nextRunAt = Math.max(nextRunAt, limitedUntil)
        const cursor = page.done
          ? (page.nextPoll ?? page.cursor ?? state.cursor)
          : (page.cursor ?? state.cursor)
        state = {
          connectionId: connection.id,
          resource: resource.name,
          phase: page.done ? 'poll' : state.phase,
          ...(cursor === undefined ? {} : { cursor }),
          lastRunAt: time2.toISOString(),
          nextRunAt: new Date(nextRunAt).toISOString(),
          records: state.records + count,
          ...(limitedUntil === undefined ? {} : { error: limitedText(new Date(limitedUntil)) }),
        }
        // The cursor is stored after each page. A crash here reads this one page again: the
        // changes are upserts, so the mirror stays right.
        await store.setSyncState(state)
        result.pages += 1
        result.changes += count
        result.nextRunAt = nextRunAt
        emit('page', {
          connectionId: connection.id,
          tenant: connection.tenant,
          connector: connector.id,
          resource: resource.name,
          phase: before.phase,
          changes: count,
          records: state.records,
          done: page.done,
        })
        logger.debug?.('A page is stored.', {
          connectionId: connection.id,
          resource: resource.name,
          phase: before.phase,
          changes: count,
          done: page.done,
        })

        const recovered = failuresOf(before) > 0 || connection.status === 'degraded'
        const finishedBackfill = page.done && before.phase === 'backfill'
        if (recovered || finishedBackfill) connection = await settle(connection, connector)

        if (limitedUntil !== undefined) {
          noteRateLimit(connection, resource, limitedUntil, time2.getTime())
          result.rateLimited += 1
          break
        }
        observed = undefined
        if (page.done) break
      }
      return result
    } catch (error) {
      // A store error outside a page. The state did not change; the next pass tries again.
      result.errors += 1
      result.stillDue = false
      result.nextRunAt = now().getTime() + retryMs
      logger.error?.('A turn of the worker failed.', {
        connectionId: task.connection.id,
        resource: resource.name,
        error: safeErrorText(error),
      })
      return result
    } finally {
      controllers.delete(controller)
      running.delete(key)
      if (lease) await lease.release().catch(() => undefined)
    }
  }

  /** The time to wait for, when the service said that the limit is used up. */
  function waitOf(limit: RateLimit | undefined, time: number): number | undefined {
    if (!limit || limit.remaining === undefined || limit.remaining > 0) return undefined
    const reset = parseTime(limit.resetAt)
    return reset !== undefined && reset > time ? reset : undefined
  }

  function noteRateLimit(
    connection: Connection,
    resource: SyncResource,
    until: number,
    time: number,
  ): void {
    connectionWait.set(connection.id, Math.max(connectionWait.get(connection.id) ?? 0, until))
    const payload = {
      connectionId: connection.id,
      tenant: connection.tenant,
      connector: connection.connector,
      resource: resource.name,
      until: new Date(until).toISOString(),
      waitMs: until - time,
    }
    logger.info?.('The service rate limit is used up. The worker waits.', payload)
    emit('rate-limit', payload)
  }

  async function fail(
    connection: Connection,
    state: SyncState,
    error: unknown,
    observed: RateLimit | undefined,
    result: SliceResult,
  ): Promise<void> {
    const time = now()
    const { resource } = state
    const connector = biscuit.connectors.get(connection.connector)
    const syncResource = connector?.sync?.find(candidate => candidate.name === resource)
    let credentials: Credentials | undefined
    try {
      credentials = await store.getCredentials(connection.id)
    } catch {
      credentials = undefined
    }
    const message = safeErrorText(error, credentials)
    const code = isBiscuitError(error) ? error.code : 'ERROR'
    const event = {
      connectionId: connection.id,
      tenant: connection.tenant,
      connector: connection.connector,
      resource,
    }

    if (isBiscuitError(error, 'RATE_LIMITED')) {
      const limit = rateLimitOf(error) ?? observed
      const reset = parseTime(limit?.resetAt)
      const until =
        reset !== undefined && reset > time.getTime() ? reset : time.getTime() + rateLimitFallbackMs
      await store.setSyncState({
        ...state,
        lastRunAt: time.toISOString(),
        nextRunAt: new Date(until).toISOString(),
        error: limitedText(new Date(until)),
      })
      result.rateLimited += 1
      result.nextRunAt = until
      if (syncResource) noteRateLimit(connection, syncResource, until, time.getTime())
      return
    }

    const failures = failuresOf(state) + 1
    result.errors += 1

    if (isBiscuitError(error, 'NEEDS_REAUTH')) {
      // No retry time: the resource is due as soon as a person connects again.
      await store.setSyncState({
        ...state,
        lastRunAt: time.toISOString(),
        nextRunAt: time.toISOString(),
        error: failedText(failures, message),
      })
      logger.warn?.('The connection needs a new grant.', { ...event, error: message })
      emit('error', { ...event, code, message, failures })
      await advance(connection, 'expire')
      return
    }

    const nextRunAt = time.getTime() + backoffMs(failures)
    await store.setSyncState({
      ...state,
      lastRunAt: time.toISOString(),
      nextRunAt: new Date(nextRunAt).toISOString(),
      error: failedText(failures, message),
    })
    result.nextRunAt = nextRunAt
    logger.warn?.('A pull failed. The worker backs off.', {
      ...event,
      code,
      error: message,
      failures,
      nextRunAt: new Date(nextRunAt).toISOString(),
    })
    emit('error', {
      ...event,
      code,
      message,
      failures,
      nextRunAt: new Date(nextRunAt).toISOString(),
    })
    if (failures >= degradedAfter && connector) await settle(connection, connector)
  }

  // ── one pass ──

  async function collect(
    only: readonly string[] | undefined,
  ): Promise<{ tasks: Task[]; nextRunAt: number | undefined }> {
    const tasks: Task[] = []
    let nextRunAt: number | undefined
    const time = now().getTime()
    for (const listed of await listConnections(only)) {
      if (SKIP_STATUSES.has(listed.status)) continue
      const connector = biscuit.connectors.get(listed.connector)
      if (!connector) {
        if (!unknownConnectors.has(listed.connector)) {
          unknownConnectors.add(listed.connector)
          logger.warn?.('A connection has a connector that this worker does not know.', {
            connector: listed.connector,
          })
        }
        continue
      }
      const resources = connector.sync ?? []
      const states = await store.listSyncStates(listed.id)
      const wanted = wantedEvent(listed.status, resources, states, degradedAfter)
      const connection = wanted ? await advance(listed, wanted) : listed
      const byName = new Map(states.map(state => [state.resource, state]))
      const wait = connectionWait.get(connection.id)
      if (wait !== undefined && wait <= time) connectionWait.delete(connection.id)
      for (const resource of resources) {
        let dueAt = parseTime(byName.get(resource.name)?.nextRunAt) ?? 0
        if (wait !== undefined && wait > time) dueAt = Math.max(dueAt, wait)
        if (dueAt > time) {
          nextRunAt = earliest(nextRunAt, dueAt)
          continue
        }
        tasks.push({ connection, connector, resource, dueAt })
      }
    }
    return { tasks, nextRunAt }
  }

  async function pass(
    only: readonly string[] | undefined,
    deadline: number | undefined,
  ): Promise<PassResult> {
    const collected = await collect(only)
    const queue = fairOrder(collected.tasks, rotation)
    rotation += 1
    const result: PassResult = {
      runs: 0,
      pages: 0,
      changes: 0,
      errors: 0,
      rateLimited: 0,
      skipped: 0,
      due: 0,
      ...(collected.nextRunAt === undefined ? {} : { nextRunAt: collected.nextRunAt }),
    }
    const inFlight = new Set<Promise<void>>()
    const busy = new Map<string, number>()
    const halted = (): boolean =>
      stopping || (deadline !== undefined && now().getTime() >= deadline)

    for (;;) {
      if (!halted() && inFlight.size < concurrency) {
        const index = queue.findIndex(
          task =>
            (busy.get(task.connection.id) ?? 0) < perConnection &&
            (connectionWait.get(task.connection.id) ?? 0) <= now().getTime(),
        )
        const task = index < 0 ? undefined : queue.splice(index, 1)[0]
        if (task) {
          const id = task.connection.id
          busy.set(id, (busy.get(id) ?? 0) + 1)
          const run: Promise<void> = runSlice(task, deadline)
            .then(slice => {
              if (slice.ran) result.runs += 1
              else result.skipped += 1
              result.pages += slice.pages
              result.changes += slice.changes
              result.errors += slice.errors
              result.rateLimited += slice.rateLimited
              if (slice.stillDue) result.due += 1
              else if (slice.nextRunAt !== undefined) {
                result.nextRunAt = earliest(result.nextRunAt, slice.nextRunAt)
              }
            })
            .finally(() => {
              busy.set(id, (busy.get(id) ?? 1) - 1)
              inFlight.delete(run)
            })
          inFlight.add(run)
          continue
        }
      }
      if (inFlight.size === 0) break
      await Promise.race(inFlight)
    }
    // What is left: the budget or `stop()` cut it off, or its connection waits for a rate limit.
    for (const task of queue) {
      const wait = connectionWait.get(task.connection.id) ?? 0
      if (wait > now().getTime()) result.nextRunAt = earliest(result.nextRunAt, wait)
      else result.due += 1
    }
    return result
  }

  function track<T>(promise: Promise<T>): Promise<T> {
    activeRuns.add(promise)
    const done = (): void => void activeRuns.delete(promise)
    promise.then(done, done)
    return promise
  }

  async function runOnce(request: RunOnceOptions = {}): Promise<RunSummary> {
    const deadline =
      request.budgetMs === undefined ? undefined : now().getTime() + Math.max(0, request.budgetMs)
    const total = {
      passes: 0,
      runs: 0,
      pages: 0,
      changes: 0,
      errors: 0,
      rateLimited: 0,
      skipped: 0,
    }
    let last: PassResult
    for (;;) {
      last = await pass(request.connectionIds, deadline)
      total.passes += 1
      total.runs += last.runs
      total.pages += last.pages
      total.changes += last.changes
      total.errors += last.errors
      total.rateLimited += last.rateLimited
      total.skipped += last.skipped
      const again =
        deadline !== undefined &&
        !stopping &&
        last.due > 0 &&
        last.pages > 0 &&
        now().getTime() < deadline
      if (!again) break
    }
    return {
      ...total,
      due: last.due,
      budgetExhausted: deadline !== undefined && last.due > 0 && now().getTime() >= deadline,
      ...(last.nextRunAt === undefined
        ? {}
        : { nextRunAt: new Date(last.nextRunAt).toISOString() }),
    }
  }

  async function runLoop(): Promise<void> {
    while (!stopping) {
      let result: PassResult
      try {
        result = await pass(undefined, undefined)
      } catch (error) {
        logger.error?.('A pass of the worker failed.', { error: safeErrorText(error) })
        await sleep(idleMs, wake.signal)
        continue
      }
      if (stopping) break
      const time = now().getTime()
      let wait: number
      if (result.due > 0 && result.pages > 0) {
        // An open backfill: go on at once, but let other work of the process run.
        wait = 0
      } else if (result.due > 0) {
        wait = retryMs
      } else {
        const untilNext = result.nextRunAt === undefined ? idleMs : result.nextRunAt - time
        wait = Math.min(idleMs, Math.max(1, untilNext))
        if (result.runs === 0) {
          emit('idle', {
            ...(result.nextRunAt === undefined
              ? {}
              : { nextRunAt: new Date(result.nextRunAt).toISOString() }),
          })
        }
      }
      await sleep(wait, wake.signal)
    }
  }

  // ── status ──

  async function findConnection(
    connectionId: string,
    tenant: string | undefined,
  ): Promise<Connection> {
    if (tenant !== undefined) {
      const found = await store.getConnection(tenant, connectionId)
      if (found) return found
    } else if (options.connections) {
      const found = (await options.connections()).find(connection => connection.id === connectionId)
      if (found) return (await store.getConnection(found.tenant, found.id)) ?? found
    } else if (options.tenants !== undefined) {
      for (const candidate of await resolveTenants()) {
        const found = await store.getConnection(candidate, connectionId)
        if (found) return found
      }
    } else {
      const found = (await syncableConnections())?.find(
        connection => connection.id === connectionId,
      )
      if (found) return found
    }
    throw new BiscuitError('NOT_FOUND', `Connection ${connectionId} was not found.`)
  }

  async function status(
    connectionId: string,
    request: { tenant?: string } = {},
  ): Promise<ConnectionSyncStatus> {
    const connection = await findConnection(connectionId, request.tenant)
    const connector = biscuit.connectors.get(connection.connector)
    const resources = connector?.sync ?? []
    const states = new Map(
      (await store.listSyncStates(connection.id)).map(state => [state.resource, state]),
    )
    const time = now().getTime()
    const stopped = connection.status === 'needs-reauth' || connection.status === 'removed'

    const list: ResourceSyncStatus[] = resources.map(resource => {
      const state = states.get(resource.name)
      const issue = readIssue(state?.error)
      const phase = state?.phase ?? 'backfill'
      const limited = issue.kind === 'rate-limited' ? parseTime(issue.until) : undefined
      const waiting = limited !== undefined && limited > time
      let activity: ResourceActivity = phase === 'poll' ? 'polling' : 'backfill'
      if (!state) activity = 'not-started'
      if (issue.kind === 'failed') activity = 'failing'
      if (waiting) activity = 'rate-limited'
      if (stopped) activity = 'stopped'
      return {
        resource: resource.name,
        types: resource.types,
        phase,
        activity,
        running: running.has(keyOf(connection.id, resource.name)),
        records: state?.records ?? 0,
        pollSeconds: resource.pollSeconds ?? defaultPollSeconds,
        ...(state?.lastRunAt === undefined ? {} : { lastRunAt: state.lastRunAt }),
        ...(state?.nextRunAt === undefined ? {} : { nextRunAt: state.nextRunAt }),
        ...(issue.kind === 'failed' ? { error: issue.message } : {}),
        failures: issue.kind === 'failed' ? issue.failures : 0,
        ...(waiting && limited !== undefined
          ? { rateLimitedUntil: new Date(limited).toISOString(), rateLimitWaitMs: limited - time }
          : {}),
      }
    })

    return {
      connectionId: connection.id,
      tenant: connection.tenant,
      connector: connection.connector,
      status: connection.status,
      resources: list,
      backfill: await progressOf(connection, resources, list),
    }
  }

  async function progressOf(
    connection: Connection,
    resources: readonly SyncResource[],
    list: readonly ResourceSyncStatus[],
  ): Promise<BackfillProgress> {
    const resourcesTotal = list.length
    const resourcesDone = list.filter(item => item.phase === 'poll').length
    const records = list.reduce((sum, item) => sum + item.records, 0)
    const counts = { resourcesDone, resourcesTotal, records }
    if (resourcesTotal === 0) {
      return { ...counts, percent: 100, known: true, note: 'This connector has nothing to sync.' }
    }
    if (resourcesDone === resourcesTotal) {
      return { ...counts, percent: 100, known: true, note: 'The backfill is complete.' }
    }
    const unknown: BackfillProgress = {
      ...counts,
      known: false,
      note:
        `The backfill finished ${resourcesDone} of ${resourcesTotal} resources and read ` +
        `${records} records. The service gives no total, so the percent is not known.`,
    }
    if (!options.estimateTotal) return unknown
    let total = 0
    let read = 0
    for (const [index, resource] of resources.entries()) {
      const item = list[index]
      if (!item) return unknown
      if (item.phase === 'poll') {
        // A finished resource counts in full.
        total += item.records
        read += item.records
        continue
      }
      const estimate = await options.estimateTotal(connection, resource)
      if (!isNumber(estimate) || !Number.isFinite(estimate) || estimate <= 0) return unknown
      total += Math.max(estimate, item.records)
      read += item.records
    }
    // 100 is for a complete backfill only.
    const percent = total === 0 ? 0 : Math.min(99, Math.floor((read / total) * 100))
    return {
      ...counts,
      total,
      percent,
      known: true,
      note: `The backfill read ${read} of about ${total} records. The total is an estimate of the host app.`,
    }
  }

  // ── public ──

  return {
    start() {
      if (loop) return
      stopping = false
      wake = new AbortController()
      loop = runLoop().finally(() => {
        loop = undefined
      })
    },
    async stop(request = {}) {
      stopping = true
      wake.abort()
      if (request.abort) for (const controller of controllers) controller.abort()
      await Promise.allSettled([...(loop ? [loop] : []), ...activeRuns])
      stopping = false
    },
    runOnce(request) {
      return track(runOnce(request))
    },
    status,
    on(event, listener) {
      let set = listeners.get(event)
      if (!set) listeners.set(event, (set = new Set()))
      set.add(listener as (payload: never) => void)
      return () => void set.delete(listener as (payload: never) => void)
    },
  }
}

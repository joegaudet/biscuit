import { randomUUID } from 'node:crypto'
import { isArray, isNumber, isPlainObject, isString } from '@sindresorhus/is'
import { BiscuitError } from './errors.js'
import { getPath, refKey, sameRef, toRef } from './util.js'
import type {
  Approval,
  Connection,
  Credentials,
  Link,
  MirrorRecord,
  Query,
  QueryPage,
  RecordRef,
  Store,
  StoredRecord,
  SyncState,
  Visibility,
} from './types.js'

export interface MemoryStoreOptions {
  readonly now?: () => Date
}

export const DEFAULT_QUERY_LIMIT = 50
export const MAX_QUERY_LIMIT = 500

type ApprovalState = Approval['state']
/** The states that a change of state can start from. The Postgres store has the same table. */
const TRANSITIONS: Readonly<Record<ApprovalState, readonly ApprovalState[]>> = {
  pending: [],
  approved: ['pending'],
  rejected: ['pending'],
  expired: ['pending'],
  failed: ['pending', 'approved'],
}

function copy<T>(value: T): T {
  return structuredClone(value)
}

/** Fail closed: a call with no tenant is an error, never an empty answer. */
function need(tenant: unknown): string {
  if (!isString(tenant) || tenant === '') {
    throw new BiscuitError('INVALID_INPUT', 'The store needs a tenant for each call.')
  }
  return tenant
}

/** Equal JSON. The order of the keys of an object does not count. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (isArray(a) && isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a).filter(key => a[key] !== undefined)
    return (
      keys.length === Object.keys(b).filter(key => b[key] !== undefined).length &&
      keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
    )
  }
  return false
}

function leaseTtl(ttlMs: unknown): number {
  if (!isNumber(ttlMs) || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new BiscuitError('INVALID_INPUT', 'The ttl of a lease must be a number above 0.')
  }
  return ttlMs
}

function linkKey(link: Link): string {
  return JSON.stringify([refKey(link.from), refKey(link.to), link.relation, link.source])
}

function time(value: string | undefined): number {
  const parsed = value === undefined ? Number.NaN : Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

/** The fields that make a record "changed". `syncedAt` is not one of them. */
function sameRecord(a: MirrorRecord, b: MirrorRecord): boolean {
  return (
    sameJson(a.data, b.data) &&
    sameJson(a.shared, b.shared) &&
    a.url === b.url &&
    a.title === b.title &&
    a.text === b.text &&
    a.scope === b.scope &&
    time(a.updatedAt) === time(b.updatedAt)
  )
}

function visible(record: StoredRecord, visibility: Visibility): boolean {
  if (visibility.connections && !visibility.connections.includes(record.connectionId)) return false
  if (visibility.scopes) {
    // A connector with no entry is hidden: the list says what the caller can see.
    if (!Object.hasOwn(visibility.scopes, record.connector)) return false
    const scopes = visibility.scopes[record.connector]
    if (scopes === 'all') return true
    if (!isArray(scopes)) return false
    return record.scope !== undefined && scopes.includes(record.scope)
  }
  return true
}

function searchScore(record: StoredRecord, terms: readonly string[]): number {
  const title = (record.title ?? '').toLowerCase()
  const text = (record.text ?? '').toLowerCase()
  let score = 0
  for (const term of terms) {
    const inTitle = title.split(term).length - 1
    const inText = text.split(term).length - 1
    if (inTitle + inText === 0) return 0
    score += inTitle * 3 + inText
  }
  return score
}

/** The sort keys of a row: the score (for `relevance`), the time, then a key that is unique. */
type SortKey = readonly [score: number, time: number, tie: string]
type Order = NonNullable<Query['order']>

function compareKeys(order: Order, a: SortKey, b: SortKey): number {
  let diff = order === 'relevance' ? b[0] - a[0] : 0
  if (diff === 0) diff = order === 'updated-asc' ? a[1] - b[1] : b[1] - a[1]
  if (diff !== 0) return diff
  if (a[2] === b[2]) return 0
  // The unique key runs the same way as the time.
  const up = a[2] < b[2] ? -1 : 1
  return order === 'updated-asc' ? up : -up
}

function decodeCursor(cursor: string, order: Order): SortKey {
  const bad = () => new BiscuitError('INVALID_INPUT', 'The cursor does not belong to this query.')
  let data: unknown
  try {
    data = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  } catch {
    throw bad()
  }
  if (!isPlainObject(data) || data.o !== order || !isArray(data.k)) throw bad()
  const [score, at, tie] = data.k
  if (!isNumber(score) || !isNumber(at) || !isString(tie)) throw bad()
  return [score, at, tie]
}

/**
 * A complete store in memory, for tests and development. Nothing is encrypted or kept.
 *
 * It follows the same contract as the Postgres store of `@biscuit-ts/store`, and runs the same
 * conformance suite. Two things differ on purpose: search is a substring match with no stemming,
 * and there is no semantic search.
 */
export function memoryStore(options: MemoryStoreOptions = {}): Store {
  const now = options.now ?? (() => new Date())
  const connections = new Map<string, Connection>()
  const credentials = new Map<string, Credentials>()
  /** One row for each record of each connection: two accounts can hold the same record. */
  const records = new Map<string, StoredRecord>()
  const links = new Map<string, Map<string, Link>>()
  const syncStates = new Map<string, SyncState>()
  const deliveries = new Set<string>()
  const leases = new Map<string, { token: string; expiresAt: number }>()
  const approvals = new Map<string, Approval>()
  /** Counts the writes, so two copies with one `syncedAt` still have a newest one. */
  let writes = 0
  const written = new Map<string, number>()

  const recordKey = (tenant: string, connectionId: string, ref: RecordRef): string =>
    JSON.stringify([tenant, connectionId, ref.connector, ref.type, ref.id])
  const tenantLinks = (tenant: string): Map<string, Link> => {
    let map = links.get(tenant)
    if (!map) {
      map = new Map()
      links.set(tenant, map)
    }
    return map
  }
  const ownConnection = (tenant: string, id: string): Connection | undefined => {
    const connection = connections.get(id)
    return connection?.tenant === tenant ? connection : undefined
  }
  /** Each copy of a record that a connection of the tenant holds. */
  const copies = (tenant: string, ref: RecordRef): [string, StoredRecord][] =>
    [...records].filter(([, record]) => record.tenant === tenant && sameRef(record, ref))
  /** Removes the links of refs that no connection of the tenant holds any more. */
  const unlink = (tenant: string, gone: readonly RecordRef[]): void => {
    const map = links.get(tenant)
    if (!map) return
    for (const ref of gone) {
      if (copies(tenant, ref).length > 0) continue
      for (const [key, link] of map) {
        if (sameRef(link.from, ref) || sameRef(link.to, ref)) map.delete(key)
      }
    }
  }

  const store: Store = {
    async createConnection(connection, secret) {
      need(connection.tenant)
      if (connections.has(connection.id)) {
        throw new BiscuitError('INVALID_INPUT', `Connection ${connection.id} exists already.`)
      }
      const stamp = now().toISOString()
      const created: Connection = { ...copy(connection), createdAt: stamp, updatedAt: stamp }
      connections.set(created.id, created)
      credentials.set(created.id, copy(secret))
      return copy(created)
    },
    async getConnection(tenant, id) {
      const connection = ownConnection(need(tenant), id)
      return connection ? copy(connection) : undefined
    },
    async listConnections(tenant, filter = {}) {
      need(tenant)
      return [...connections.values()]
        .filter(
          connection =>
            connection.tenant === tenant &&
            (filter.connector === undefined || connection.connector === filter.connector) &&
            (filter.userId === undefined || connection.userId === filter.userId),
        )
        .map(copy)
    },
    async findConnections(connector, account) {
      return [...connections.values()]
        .filter(connection => connection.connector === connector && connection.account === account)
        .map(copy)
    },
    async updateConnection(tenant, id, patch) {
      const connection = ownConnection(need(tenant), id)
      if (!connection) throw new BiscuitError('NOT_FOUND', `Connection ${id} was not found.`)
      const updated: Connection = {
        ...connection,
        ...(patch.status === undefined ? {} : { status: patch.status }),
        ...(patch.scopes === undefined ? {} : { scopes: [...patch.scopes] }),
        ...(patch.meta === undefined ? {} : { meta: copy(patch.meta) }),
        ...(patch.accountLabel === undefined ? {} : { accountLabel: patch.accountLabel }),
        updatedAt: now().toISOString(),
      }
      connections.set(id, updated)
      return copy(updated)
    },
    async removeConnection(tenant, id) {
      if (!ownConnection(need(tenant), id)) return
      connections.delete(id)
      credentials.delete(id)
      for (const [key, state] of syncStates) if (state.connectionId === id) syncStates.delete(key)
      const gone: RecordRef[] = []
      for (const [key, record] of records) {
        if (record.connectionId !== id) continue
        records.delete(key)
        written.delete(key)
        gone.push(toRef(record))
      }
      // The links of records that only this connection held go with it.
      unlink(tenant, gone)
    },
    async getCredentials(connectionId) {
      const secret = credentials.get(connectionId)
      return secret ? copy(secret) : undefined
    },
    async setCredentials(connectionId, secret) {
      if (!connections.has(connectionId)) {
        throw new BiscuitError('NOT_FOUND', `Connection ${connectionId} was not found.`)
      }
      credentials.set(connectionId, copy(secret))
    },

    async applyChanges(connection, changes) {
      const tenant = need(connection.tenant)
      // The tenant comes from the stored connection, not from the object of the caller.
      if (!ownConnection(tenant, connection.id)) {
        throw new BiscuitError(
          'NOT_FOUND',
          `Connection ${connection.id} was not found in this tenant.`,
        )
      }
      const changed = new Map<string, RecordRef>()
      const gone: RecordRef[] = []
      const syncedAt = now().toISOString()
      for (const change of changes) {
        if (change.op === 'refetch') continue
        const ref = toRef(change.op === 'upsert' ? change.record : change.ref)
        const key = recordKey(tenant, connection.id, ref)
        if (change.op === 'delete' || change.record.deleted) {
          // A delete of a record that is not there changes nothing.
          if (!records.delete(key)) continue
          written.delete(key)
          gone.push(ref)
        } else {
          const before = records.get(key)
          // The same content again is not a change: the row and its `syncedAt` stay.
          if (before && sameRecord(before, change.record)) continue
          records.set(key, {
            ...copy(change.record),
            tenant,
            connectionId: connection.id,
            syncedAt,
          })
          written.set(key, ++writes)
        }
        changed.set(refKey(ref), ref)
      }
      unlink(tenant, gone)
      return [...changed.values()]
    },
    async getRecord(tenant, ref) {
      // Two connections of a tenant can hold the same record: the newest copy wins.
      const newest = copies(need(tenant), ref).sort(
        ([keyA, a], [keyB, b]) =>
          time(b.syncedAt) - time(a.syncedAt) ||
          (written.get(keyB) ?? 0) - (written.get(keyA) ?? 0),
      )[0]
      return newest ? copy(newest[1]) : undefined
    },
    async query(tenant, query: Query, visibility: Visibility): Promise<QueryPage> {
      need(tenant)
      const terms = (query.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const since = query.updatedSince === undefined ? undefined : time(query.updatedSince)
      const where = Object.entries(query.where ?? {})
      for (const [path] of where) {
        if (path === '' || path.split('.').includes('')) {
          throw new BiscuitError(
            'INVALID_INPUT',
            'A `where` path must be a dot path with no empty part.',
          )
        }
      }
      let linked: Set<string> | undefined
      if (query.linkedTo) {
        linked = new Set()
        for (const link of await store.links(tenant, query.linkedTo)) {
          linked.add(refKey(sameRef(link.from, query.linkedTo) ? link.to : link.from))
        }
      }

      const found: { record: StoredRecord; key: SortKey }[] = []
      for (const record of records.values()) {
        if (record.tenant !== tenant || !visible(record, visibility)) continue
        if (query.connectors && !query.connectors.includes(record.connector)) continue
        if (query.shared) {
          if (query.type !== undefined && record.shared?.type !== query.type) continue
        } else if (query.type !== undefined && record.type !== query.type) continue
        if (query.ids && !query.ids.includes(record.id)) continue
        if (linked && !linked.has(refKey(record))) continue
        if (since !== undefined && time(record.updatedAt ?? record.syncedAt) < since) continue
        if (where.length > 0) {
          const base: unknown = query.shared ? record.shared : record.data
          // Strict equality at the path. A scalar does not match a list that holds it.
          if (!where.every(([path, expected]) => sameJson(getPath(base, path), expected))) continue
        }
        const score = terms.length > 0 ? searchScore(record, terms) : 0
        if (terms.length > 0 && score === 0) continue
        found.push({
          record: terms.length > 0 ? { ...record, score } : record,
          key: [
            score,
            time(record.updatedAt ?? record.syncedAt),
            JSON.stringify([record.connector, record.type, record.id, record.connectionId]),
          ],
        })
      }

      const order: Order = query.order ?? (terms.length > 0 ? 'relevance' : 'updated-desc')
      found.sort((a, b) => compareKeys(order, a.key, b.key))

      const limit = Math.min(
        Math.max(1, Math.trunc(isNumber(query.limit) ? query.limit : DEFAULT_QUERY_LIMIT)),
        MAX_QUERY_LIMIT,
      )
      // A keyset cursor: the sort keys of the last row. A row that comes or goes between two
      // pages does not move the rows after it.
      let rest = found
      if (query.cursor !== undefined) {
        const last = decodeCursor(query.cursor, order)
        rest = found.filter(item => compareKeys(order, last, item.key) < 0)
      }
      const page = rest.slice(0, limit)
      const result = page.map(item => copy(item.record))
      if (rest.length <= limit) return { records: result }
      const cursor = JSON.stringify({ o: order, k: page.at(-1)!.key })
      return { records: result, cursor: Buffer.from(cursor).toString('base64url') }
    },
    async putLinks(tenant, added) {
      const map = tenantLinks(need(tenant))
      for (const link of added) {
        const clean: Link = {
          from: toRef(link.from),
          to: toRef(link.to),
          relation: link.relation,
          source: link.source,
        }
        map.set(linkKey(clean), clean)
      }
    },
    async clearLinks(tenant, from, source) {
      const map = links.get(need(tenant))
      if (!map) return
      for (const [key, link] of map) {
        if (sameRef(link.from, from) && (source === undefined || link.source === source)) {
          map.delete(key)
        }
      }
    },
    async links(tenant, ref) {
      const map = links.get(need(tenant))
      if (!map) return []
      return [...map.values()]
        .filter(link => sameRef(link.from, ref) || sameRef(link.to, ref))
        .map(copy)
    },

    async getSyncState(connectionId, resource) {
      const state = syncStates.get(`${connectionId}\n${resource}`)
      return state ? copy(state) : undefined
    },
    async setSyncState(state) {
      syncStates.set(`${state.connectionId}\n${state.resource}`, copy(state))
    },
    async listSyncStates(connectionId) {
      return [...syncStates.values()].filter(state => state.connectionId === connectionId).map(copy)
    },
    async claimDelivery(connector, deliveryId) {
      if (!connector || !deliveryId) {
        throw new BiscuitError('INVALID_INPUT', 'A delivery needs a connector and an id.')
      }
      const key = `${connector}\n${deliveryId}`
      if (deliveries.has(key)) return false
      deliveries.add(key)
      return true
    },
    async releaseDelivery(connector, deliveryId) {
      deliveries.delete(`${connector}\n${deliveryId}`)
    },
    async lease(key, ttlMs) {
      if (!isString(key) || key === '') {
        throw new BiscuitError('INVALID_INPUT', 'A lease needs a key.')
      }
      const ttl = leaseTtl(ttlMs)
      const held = leases.get(key)
      // The clock of the store decides, like the database clock of the Postgres store.
      if (held && held.expiresAt > now().getTime()) return undefined
      const token = randomUUID()
      leases.set(key, { token, expiresAt: now().getTime() + ttl })
      return {
        token,
        async renew(next) {
          const current = leases.get(key)
          if (current?.token !== token || current.expiresAt <= now().getTime()) return false
          current.expiresAt = now().getTime() + leaseTtl(next ?? ttl)
          return true
        },
        async release() {
          if (leases.get(key)?.token === token) leases.delete(key)
        },
      }
    },
    async listSyncableConnections(options = {}) {
      const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 100)), MAX_QUERY_LIMIT)
      let after: readonly [string, string] | undefined
      if (options.cursor !== undefined) {
        try {
          const data: unknown = JSON.parse(Buffer.from(options.cursor, 'base64url').toString())
          if (isArray(data) && isString(data[0]) && isString(data[1])) after = [data[0], data[1]]
        } catch {
          // Falls to the error below.
        }
        if (!after) throw new BiscuitError('INVALID_INPUT', 'The cursor is not valid.')
      }
      const sortKey = (connection: Connection): readonly [string, string] => [
        connection.createdAt,
        connection.id,
      ]
      const less = (a: readonly [string, string], b: readonly [string, string]): boolean =>
        a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
      const rows = [...connections.values()]
        .filter(connection => connection.status !== 'removed')
        .filter(connection => !after || less(after, sortKey(connection)))
        .sort((a, b) => (less(sortKey(a), sortKey(b)) ? -1 : 1))
      const page = rows.slice(0, limit)
      const last = page.at(-1)
      return {
        connections: page.map(copy),
        ...(rows.length > limit && last
          ? { cursor: Buffer.from(JSON.stringify(sortKey(last))).toString('base64url') }
          : {}),
      }
    },

    async createApproval(approval) {
      need(approval.tenant)
      if (approvals.has(approval.id)) {
        throw new BiscuitError('INVALID_INPUT', `Approval ${approval.id} exists already.`)
      }
      approvals.set(approval.id, copy(approval))
      return copy(approval)
    },
    async getApproval(tenant, id) {
      const approval = approvals.get(id)
      return approval?.tenant === need(tenant) ? copy(approval) : undefined
    },
    async listApprovals(tenant, filter = {}) {
      need(tenant)
      return [...approvals.values()]
        .filter(
          approval =>
            approval.tenant === tenant &&
            (filter.state === undefined || approval.state === filter.state),
        )
        .sort((a, b) => time(b.createdAt) - time(a.createdAt) || (a.id < b.id ? -1 : 1))
        .map(copy)
    },
    async updateApproval(tenant, id, patch) {
      const approval = approvals.get(id)
      if (approval?.tenant !== need(tenant)) {
        throw new BiscuitError('NOT_FOUND', `Approval ${id} was not found.`)
      }
      let decidedAt = patch.decidedAt
      if (patch.state !== undefined) {
        if (!Object.hasOwn(TRANSITIONS, patch.state)) {
          throw new BiscuitError('INVALID_INPUT', 'The patch has an unknown approval state.')
        }
        // Compare and set. No `await` comes between the read and the write, so of two approves
        // at one time, one wins and one throws.
        if (!TRANSITIONS[patch.state].includes(approval.state)) {
          // Two readers can both see that a pending approval is too old. The second changes nothing.
          if (patch.state === 'expired' && approval.state === 'expired') return copy(approval)
          throw new BiscuitError(
            'REFUSED',
            `Approval ${id} is ${approval.state}. It cannot change to ${patch.state}.`,
            { details: { approvalId: id, state: approval.state, to: patch.state } },
          )
        }
        // A decision gets a time. A failure after an approve keeps the time of the approve.
        if (patch.state !== 'failed' || decidedAt !== undefined) {
          decidedAt ??= approval.decidedAt ?? now().toISOString()
        }
      }
      // Only these fields change. The id, the tenant, the action, the input and the caller stay.
      const updated: Approval = {
        ...approval,
        ...(patch.state === undefined ? {} : { state: patch.state }),
        ...(decidedAt === undefined ? {} : { decidedAt }),
        ...(patch.decidedBy === undefined ? {} : { decidedBy: patch.decidedBy }),
        ...(patch.reason === undefined ? {} : { reason: patch.reason }),
        ...(patch.result === undefined ? {} : { result: copy(patch.result) }),
        ...(patch.error === undefined ? {} : { error: patch.error }),
      }
      approvals.set(id, updated)
      return copy(updated)
    },
  }
  return store
}

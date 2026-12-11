import { isArray, isPlainObject } from '@sindresorhus/is'
import { BiscuitError } from './errors.js'
import { getPath, refKey, sameRef, toRef } from './util.js'
import type {
  Approval,
  Change,
  Connection,
  Credentials,
  Json,
  Link,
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
export const MAX_QUERY_LIMIT = 200

function copy<T>(value: T): T {
  return structuredClone(value)
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (isArray(a) && isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameJson(item, b[index]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every(key => sameJson(a[key], b[key]))
  }
  return false
}

/** Equal, or a list that holds the value. */
function matchesWhere(actual: unknown, expected: Json): boolean {
  if (sameJson(actual, expected)) return true
  return isArray(actual) && !isArray(expected) && actual.some(item => sameJson(item, expected))
}

function linkKey(link: Link): string {
  return JSON.stringify([refKey(link.from), refKey(link.to), link.relation, link.source])
}

function time(value: string | undefined): number {
  const parsed = value === undefined ? Number.NaN : Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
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

/** A complete store in memory, for tests and development. Nothing is encrypted or kept. */
export function memoryStore(options: MemoryStoreOptions = {}): Store {
  const now = options.now ?? (() => new Date())
  const connections = new Map<string, Connection>()
  const credentials = new Map<string, Credentials>()
  const records = new Map<string, StoredRecord>()
  const links = new Map<string, Map<string, Link>>()
  const syncStates = new Map<string, SyncState>()
  const deliveries = new Set<string>()
  const approvals = new Map<string, Approval>()

  const recordKey = (tenant: string, ref: RecordRef): string => `${tenant}\n${refKey(ref)}`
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
    return tenant && connection?.tenant === tenant ? connection : undefined
  }

  const store: Store = {
    async createConnection(connection, secret) {
      if (!connection.tenant)
        throw new BiscuitError('INVALID_INPUT', 'A connection needs a tenant.')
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
      const connection = ownConnection(tenant, id)
      return connection ? copy(connection) : undefined
    },
    async listConnections(tenant, filter = {}) {
      if (!tenant) return []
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
      const connection = ownConnection(tenant, id)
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
      if (!ownConnection(tenant, id)) return
      connections.delete(id)
      credentials.delete(id)
      for (const [key, state] of syncStates) if (state.connectionId === id) syncStates.delete(key)
      for (const [key, record] of records) {
        if (record.connectionId !== id) continue
        records.delete(key)
        await store.clearLinks(tenant, toRef(record))
      }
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
      if (!connection.tenant)
        throw new BiscuitError('INVALID_INPUT', 'A connection needs a tenant.')
      const changed = new Map<string, RecordRef>()
      const syncedAt = now().toISOString()
      for (const change of changes as readonly Change[]) {
        if (change.op === 'refetch') continue
        const ref = toRef(change.op === 'upsert' ? change.record : change.ref)
        const key = recordKey(connection.tenant, ref)
        if (change.op === 'delete' || change.record.deleted) {
          if (!records.delete(key)) continue
        } else {
          records.set(key, {
            ...copy(change.record),
            tenant: connection.tenant,
            connectionId: connection.id,
            syncedAt,
          })
        }
        changed.set(refKey(ref), ref)
      }
      return [...changed.values()]
    },
    async getRecord(tenant, ref) {
      if (!tenant) return undefined
      const record = records.get(recordKey(tenant, ref))
      return record ? copy(record) : undefined
    },
    async query(tenant, query: Query, visibility: Visibility): Promise<QueryPage> {
      if (!tenant) return { records: [] }
      const terms = (query.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const since = query.updatedSince === undefined ? undefined : time(query.updatedSince)
      let linked: Set<string> | undefined
      if (query.linkedTo) {
        linked = new Set()
        for (const link of await store.links(tenant, query.linkedTo)) {
          linked.add(refKey(sameRef(link.from, query.linkedTo) ? link.to : link.from))
        }
      }

      const found: StoredRecord[] = []
      for (const record of records.values()) {
        if (record.tenant !== tenant || !visible(record, visibility)) continue
        if (query.connectors && !query.connectors.includes(record.connector)) continue
        if (query.shared) {
          if (!record.shared) continue
          if (query.type !== undefined && record.shared.type !== query.type) continue
        } else if (query.type !== undefined && record.type !== query.type) continue
        if (query.ids && !query.ids.includes(record.id)) continue
        if (linked && !linked.has(refKey(record))) continue
        if (since !== undefined && time(record.updatedAt ?? record.syncedAt) < since) continue
        if (query.where) {
          const base: unknown = query.shared ? record.shared : record.data
          const matches = Object.entries(query.where).every(([path, expected]) =>
            matchesWhere(getPath(base, path), expected),
          )
          if (!matches) continue
        }
        if (terms.length > 0) {
          const score = searchScore(record, terms)
          if (score === 0) continue
          found.push({ ...record, score })
        } else {
          found.push(record)
        }
      }

      const order = query.order ?? (terms.length > 0 ? 'relevance' : 'updated-desc')
      const updated = (record: StoredRecord): number => time(record.updatedAt ?? record.syncedAt)
      found.sort((a, b) => {
        let diff = 0
        if (order === 'relevance') diff = (b.score ?? 0) - (a.score ?? 0)
        if (diff === 0)
          diff = order === 'updated-asc' ? updated(a) - updated(b) : updated(b) - updated(a)
        return diff === 0 ? refKey(a).localeCompare(refKey(b)) : diff
      })

      const limit = Math.min(
        Math.max(1, Math.trunc(query.limit ?? DEFAULT_QUERY_LIMIT)),
        MAX_QUERY_LIMIT,
      )
      let offset = 0
      if (query.cursor !== undefined) {
        const text = Buffer.from(query.cursor, 'base64url').toString('utf8')
        offset = Number(text)
        if (!/^\d+$/.test(text) || !Number.isSafeInteger(offset)) {
          throw new BiscuitError('INVALID_INPUT', 'The cursor is invalid.')
        }
      }
      const page = found.slice(offset, offset + limit).map(copy)
      const next = offset + limit
      return next < found.length
        ? { records: page, cursor: Buffer.from(String(next)).toString('base64url') }
        : { records: page }
    },
    async putLinks(tenant, added) {
      if (!tenant) throw new BiscuitError('INVALID_INPUT', 'A link needs a tenant.')
      const map = tenantLinks(tenant)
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
      const map = links.get(tenant)
      if (!map) return
      for (const [key, link] of map) {
        if (sameRef(link.from, from) && (source === undefined || link.source === source)) {
          map.delete(key)
        }
      }
    },
    async links(tenant, ref) {
      const map = links.get(tenant)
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
      const key = `${connector}\n${deliveryId}`
      if (deliveries.has(key)) return false
      deliveries.add(key)
      return true
    },
    async releaseDelivery(connector, deliveryId) {
      deliveries.delete(`${connector}\n${deliveryId}`)
    },

    async createApproval(approval) {
      if (!approval.tenant) throw new BiscuitError('INVALID_INPUT', 'An approval needs a tenant.')
      if (approvals.has(approval.id)) {
        throw new BiscuitError('INVALID_INPUT', `Approval ${approval.id} exists already.`)
      }
      approvals.set(approval.id, copy(approval))
      return copy(approval)
    },
    async getApproval(tenant, id) {
      const approval = approvals.get(id)
      return tenant && approval?.tenant === tenant ? copy(approval) : undefined
    },
    async listApprovals(tenant, filter = {}) {
      if (!tenant) return []
      return [...approvals.values()]
        .filter(
          approval =>
            approval.tenant === tenant &&
            (filter.state === undefined || approval.state === filter.state),
        )
        .sort((a, b) => time(b.createdAt) - time(a.createdAt))
        .map(copy)
    },
    async updateApproval(tenant, id, patch) {
      const approval = approvals.get(id)
      if (!tenant || approval?.tenant !== tenant) {
        throw new BiscuitError('NOT_FOUND', `Approval ${id} was not found.`)
      }
      // The id and the tenant of an approval never change.
      const updated: Approval = {
        ...approval,
        ...copy(patch),
        id: approval.id,
        tenant: approval.tenant,
      }
      approvals.set(id, updated)
      return copy(updated)
    },
  }
  return store
}

// The sink of live updates: puts a changed record in the cache of a store, or takes it out.
import type { RecordRef, StoredRecord } from '@biscuit-ts/core'
import type { Store } from '@warp-drive/core'
import {
  SHARED_TYPES,
  nativeIdentifier,
  sharedIdentifier,
  type ResourceIdentifier,
} from './names.js'
import { forgetResource } from './documents.js'
import { completeResource } from './schemas.js'
import {
  normalizeResource,
  toResources,
  type JsonApiResource,
  type MappingOptions,
  type RecordFields,
} from './resource.js'

type Pushed = Parameters<Store['push']>[0]
type Key = Extract<
  NonNullable<ReturnType<Store['cacheKeyManager']['peekResourceKey']>>,
  { id: string }
>

function push(store: Store, resources: readonly JsonApiResource[]): ResourceIdentifier[] {
  // A native type has a schema only when the app gave one. Each other resource is dropped.
  const known = resources
    .filter(resource => store.schema.hasResource({ type: resource.type }))
    .map(resource => completeResource(store.schema, resource))
  if (known.length > 0) store.push({ data: known } as unknown as Pushed)
  return known.map(resource => ({ type: resource.type, id: resource.id }))
}

/**
 * Puts a record of the mirror in the cache: its shared resource, and its native resource when
 * the store has the schema. A record with `deleted: true` goes out. Each open record and each
 * list that holds it shows the new values. Returns the resources that it wrote.
 */
export function applyUpsert(
  store: Store,
  record: RecordFields & Pick<StoredRecord, 'deleted'>,
  options: MappingOptions = {},
): ResourceIdentifier[] {
  if (record.deleted) return applyRemove(store, record)
  return push(store, toResources(record, options))
}

/**
 * Puts JSON:API resources of the live feed in the cache: the resources that `liveMirror` of
 * `@biscuit-ts/dovetail` publishes. It adds the relationships of each shared resource first.
 */
export function applyResources(
  store: Store,
  resources: readonly JsonApiResource[],
  options: MappingOptions = {},
): ResourceIdentifier[] {
  return push(
    store,
    resources.map(resource => normalizeResource(resource, options)),
  )
}

/**
 * Takes one resource out of the cache, and out of each list of a `queryRecords` request of
 * this store that holds it. `false` when the cache did not have it.
 */
export function applyRemoveResource(store: Store, identifier: ResourceIdentifier): boolean {
  const key = store.cacheKeyManager.peekResourceKey(identifier)
  if (!key || key.id === null) return false
  // The cache does not take a removed record out of the list of a request. So the list goes
  // first: the handler remembers which list holds which resource.
  for (const url of forgetResource(store, identifier)) {
    const document = store.cacheKeyManager.getOrCreateDocumentIdentifier({
      url,
      method: 'GET',
      cacheOptions: { key: url },
    })
    if (document) {
      store.cache.patch({ op: 'remove', record: document, field: 'data', value: key as Key })
    }
  }
  store.cache.patch({ op: 'remove', record: key as Key })
  return true
}

/**
 * Takes a record of the mirror out of the cache: its native resource and its shared resource.
 * A ref does not say its shared type, so each shared type is checked. Returns the resources
 * that it removed.
 */
export function applyRemove(store: Store, ref: RecordRef): ResourceIdentifier[] {
  const candidates = [
    nativeIdentifier(ref),
    ...SHARED_TYPES.map(shared => sharedIdentifier(ref, shared)),
  ]
  return candidates.filter(identifier => applyRemoveResource(store, identifier))
}

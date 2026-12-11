// The default JSON:API resources of a mirrored record.
import { isPlainObject } from '@sindresorhus/is'
import type { Json, StoredRecord } from '@biscuit-ts/core'
import {
  attributeName,
  resourceId,
  resourceType,
  SHARED_OPTIONAL_FIELDS,
  sharedResourceId,
  sharedResourceType,
} from './names.js'

/** A JSON:API resource object, as Dovetail takes it. */
export interface JsonApiResource {
  type: string
  id: string
  attributes?: Record<string, Json>
  relationships?: Record<
    string,
    { data: { type: string; id: string } | { type: string; id: string }[] | null }
  >
  meta?: Record<string, Json>
}

export interface ResourceIdentifier {
  type: string
  id: string
}

type MirrorFields = Pick<
  StoredRecord,
  'connector' | 'type' | 'id' | 'data' | 'url' | 'title' | 'updatedAt' | 'shared'
>

function common(record: MirrorFields): Record<string, Json> {
  return {
    ...(record.url === undefined ? {} : { url: record.url }),
    ...(record.title === undefined ? {} : { title: record.title }),
    ...(record.updatedAt === undefined ? {} : { updatedAt: record.updatedAt }),
  }
}

/**
 * The native resource of a record. The attributes are the native data, then `url`, `title`
 * and `updatedAt` of the record. A native `id` or `type` field is renamed (`nativeId`,
 * `nativeType`). Data that is not an object goes in the attribute `value`.
 */
export function nativeResource(record: MirrorFields): JsonApiResource {
  const attributes: Record<string, Json> = {}
  if (isPlainObject(record.data)) {
    for (const [key, value] of Object.entries(record.data)) attributes[attributeName(key)] = value
  } else {
    attributes.value = record.data
  }
  return {
    type: resourceType(record.connector, record.type),
    id: resourceId(record),
    attributes: { ...attributes, ...common(record) },
  }
}

/**
 * The shared resource of a record, or `undefined` when it has no shared type. The attributes
 * are the fields of the shared record, then `url`, `title`, `updatedAt`, and `connector`,
 * `nativeType` and `nativeId`, which point at the native resource. An optional field of the
 * shared type that the record does not have is `null` (see `SHARED_OPTIONAL_FIELDS`), so a
 * client that merges resources clears it.
 */
export function sharedResource(record: MirrorFields): JsonApiResource | undefined {
  const { shared } = record
  if (!shared) return undefined
  const { type, ...fields } = shared
  // `null` for each optional field that the record does not have. A value below replaces it.
  const absent: Record<string, Json> = {}
  for (const name of SHARED_OPTIONAL_FIELDS[type] ?? []) absent[name] = null
  return {
    type: sharedResourceType(type),
    id: sharedResourceId(record),
    attributes: {
      ...absent,
      ...common(record),
      ...(JSON.parse(JSON.stringify(fields)) as Record<string, Json>),
      connector: record.connector,
      nativeType: record.type,
      nativeId: record.id,
    },
  }
}

/** The resources that the default mapping makes of a record: native, then shared. */
export function defaultResources(record: MirrorFields): JsonApiResource[] {
  const shared = sharedResource(record)
  return shared ? [nativeResource(record), shared] : [nativeResource(record)]
}

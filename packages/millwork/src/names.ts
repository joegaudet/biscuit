// Names and ids. The type names are the functions of `@biscuit-ts/dovetail/names`, so the
// records of a request and the records of the live feed are the same records.
import type { RecordRef, SharedType } from '@biscuit-ts/core'
import {
  SHARED_OPTIONAL_FIELDS,
  SHARED_RESOURCE_TYPES,
  TYPE_PREFIX,
  attributeName,
  dasherize,
  resourceType,
  sharedResourceType,
} from '@biscuit-ts/dovetail/names'

export { SHARED_OPTIONAL_FIELDS, SHARED_RESOURCE_TYPES, TYPE_PREFIX, attributeName, dasherize }

/** Each shared type of Biscuit. */
export const SHARED_TYPES: readonly SharedType[] = [
  'person',
  'message',
  'thread',
  'work-item',
  'repo',
  'event',
]

/** The resource type of a `Link`. */
export const LINK_TYPE = `${TYPE_PREFIX}link`

/** A JSON:API resource identifier. */
export interface ResourceIdentifier {
  type: string
  id: string
}

/** The type of a shared resource: `biscuit-work-item`, `biscuit-person`, … */
export function sharedType(shared: SharedType): string {
  return sharedResourceType(shared)
}

/** The type of a native resource: `biscuit-<connector>-<type>`, such as `biscuit-linear-issue`. */
export function nativeType(connector: string, type: string): string {
  return resourceType(connector, type)
}

// The connector and the native type must not hold the separator. `%` is the escape sign.
const escapePart = (part: string): string =>
  part.replace(/[%:]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
const unescapePart = (part: string): string | undefined =>
  /%(?!25|3A)/.test(part)
    ? undefined
    : part.replace(/%(25|3A)/g, (_match, code: string) => (code === '25' ? '%' : ':'))

/**
 * The id of a shared resource: `<connector>:<type>:<id>`, such as `linear:issue:ENG-42`.
 * A `:` or a `%` in the connector or in the type is escaped (`%3A`, `%25`). The record id is
 * the rest, as it is. For each usual name, the result is `sharedResourceId` of Dovetail.
 */
export function resourceId(ref: RecordRef): string {
  return `${escapePart(ref.connector)}:${escapePart(ref.type)}:${ref.id}`
}

/** Reads an id of `resourceId`. `undefined` for a text that `resourceId` did not write. */
export function parseResourceId(id: string): RecordRef | undefined {
  const match = /^([^:]+):([^:]+):(.+)$/s.exec(id)
  if (!match) return undefined
  const connector = unescapePart(match[1] ?? '')
  const type = unescapePart(match[2] ?? '')
  if (connector === undefined || type === undefined) return undefined
  return { connector, type, id: match[3] ?? '' }
}

/** The identifier of the shared resource of a record. */
export function sharedIdentifier(ref: RecordRef, shared: SharedType): ResourceIdentifier {
  return { type: sharedType(shared), id: resourceId(ref) }
}

/** The identifier of the native resource of a record. The id is the id in the service. */
export function nativeIdentifier(ref: RecordRef): ResourceIdentifier {
  return { type: nativeType(ref.connector, ref.type), id: ref.id }
}

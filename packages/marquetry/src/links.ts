// The linked records of one record, in groups by connector.
import is from '@sindresorhus/is'
import type { Link, RecordRef } from '@biscuit-ts/core'

/** The most linked records that one view shows. Each one makes one request. */
export const MAX_LINKED_RECORDS = 50

export interface LinkedItem {
  /** Unique in the list. */
  readonly key: string
  readonly ref: RecordRef
  /** `mentions`, `same-person` or a word of a connector. */
  readonly relation: string
}

export interface LinkGroup {
  readonly connector: string
  readonly items: readonly LinkedItem[]
}

/** `true` for an object with the three text keys of a record reference. */
export function isRef(value: unknown): value is RecordRef {
  return (
    is.plainObject(value) &&
    is.nonEmptyString(value['connector']) &&
    is.nonEmptyString(value['type']) &&
    is.nonEmptyString(value['id'])
  )
}

const same = (a: RecordRef, b: RecordRef): boolean =>
  a.connector === b.connector && a.type === b.type && a.id === b.id

/**
 * The other end of each link of `of`, one time each, in groups by connector. With no `of`,
 * the `to` end of each link.
 */
export function groupLinks(links: readonly unknown[], of?: RecordRef): readonly LinkGroup[] {
  const groups = new Map<string, LinkedItem[]>()
  const seen = new Set<string>()
  for (const link of links) {
    if (seen.size >= MAX_LINKED_RECORDS) break
    if (!is.plainObject(link)) continue
    const { from, to } = link as Partial<Link>
    if (!isRef(from) || !isRef(to)) continue
    const other = of && same(to, of) ? from : to
    const relation = is.string(link['relation']) ? link['relation'] : 'linked'
    const ref: RecordRef = { connector: other.connector, type: other.type, id: other.id }
    const key = JSON.stringify([ref.connector, ref.type, ref.id, relation])
    if (seen.has(key)) continue
    seen.add(key)
    const items = groups.get(ref.connector) ?? []
    items.push({ key, ref, relation })
    groups.set(ref.connector, items)
  }
  return [...groups].map(([connector, items]) => ({ connector, items }))
}

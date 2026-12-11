import { sha256Hex } from './state.js'
import { refKey, sameRef, toRef } from './util.js'
import type { Connector, Link, MirrorRecord, PersonRule, RecordRef, Store } from './types.js'

/** The relation from a person to the key that a person rule gave. An index, not a record. */
export const PERSON_KEY_RELATION = 'person-key'
const MAX_MENTIONS = 500

export interface LinkPassOptions {
  readonly store: Pick<Store, 'putLinks' | 'clearLinks' | 'links'>
  /** Each connector whose `references` read the text. */
  readonly connectors: Iterable<Pick<Connector, 'id' | 'references'>>
  readonly personRules?: readonly PersonRule[]
  readonly tenant: string
  /** The records that changed. */
  readonly records: readonly MirrorRecord[]
  /** The records that were deleted. Their links from the link pass are removed. */
  readonly deleted?: readonly RecordRef[]
}

/** Matches people by email, without case. */
export const emailRule: PersonRule = {
  name: 'email',
  key(person) {
    const email = person.email?.trim().toLowerCase()
    return email ? email : undefined
  },
}

/** The index entry that each person with one key links to. The key is hashed. */
export function personKeyRef(rule: string, key: string): RecordRef {
  return { connector: 'biscuit', type: PERSON_KEY_RELATION, id: sha256Hex(`${rule}\n${key}`) }
}

/** Finds the `mentions` links of one text. */
export function findMentions(
  from: RecordRef,
  text: string,
  connectors: Iterable<Pick<Connector, 'id' | 'references'>>,
): Link[] {
  const links = new Map<string, Link>()
  for (const connector of connectors) {
    for (const reference of connector.references ?? []) {
      const flags = reference.pattern.flags.includes('g')
        ? reference.pattern.flags
        : `${reference.pattern.flags}g`
      // A copy, so the `lastIndex` of the pattern of the connector stays as it is.
      const pattern = new RegExp(reference.pattern.source, flags)
      for (const match of text.matchAll(pattern)) {
        if (links.size >= MAX_MENTIONS) return [...links.values()]
        const to = reference.resolve(match)
        if (!to || sameRef(to, from)) continue
        const source = /^https?:\/\//i.test(match[0]) ? 'url' : 'key'
        const key = refKey(to)
        // A URL is the stronger proof, so it wins over a key to the same record.
        if (!links.has(key) || source === 'url') {
          links.set(key, { from, to: toRef(to), relation: 'mentions', source })
        }
      }
    }
  }
  return [...links.values()]
}

async function linkPerson(
  options: LinkPassOptions,
  ref: RecordRef,
  rule: PersonRule,
  key: string | undefined,
): Promise<void> {
  const { store, tenant } = options
  const source = `rule:${rule.name}`
  const before = (await store.links(tenant, ref)).filter(link => link.source === source)
  const oldPeers = before
    .filter(link => link.relation === 'same-person' && sameRef(link.to, ref))
    .map(link => link.from)
    .filter(peer => !sameRef(peer, ref))
  await store.clearLinks(tenant, ref, source)

  const members = new Map<string, RecordRef>()
  if (key !== undefined) {
    const keyRef = personKeyRef(rule.name, key)
    for (const link of await store.links(tenant, keyRef)) {
      if (link.relation !== PERSON_KEY_RELATION || link.source !== source) continue
      if (!sameRef(link.to, keyRef) || sameRef(link.from, ref)) continue
      members.set(refKey(link.from), toRef(link.from))
    }
    const links: Link[] = [{ from: ref, to: keyRef, relation: PERSON_KEY_RELATION, source }]
    for (const member of members.values()) {
      links.push({ from: ref, to: member, relation: 'same-person', source })
      links.push({ from: member, to: ref, relation: 'same-person', source })
    }
    await store.putLinks(tenant, links)
  }

  // A person who was the same before, and is not now, still has a link to this record.
  for (const peer of oldPeers) {
    if (members.has(refKey(peer))) continue
    const own = (await store.links(tenant, peer)).filter(
      link => link.source === source && sameRef(link.from, peer),
    )
    const keep = own.filter(link => !sameRef(link.to, ref))
    await store.clearLinks(tenant, peer, source)
    if (keep.length > 0) await store.putLinks(tenant, keep)
  }
}

/**
 * The link pass. For each changed record it replaces the `mentions` links that the text gives,
 * and, for a person, the `same-person` links that the person rules give.
 */
export async function linkRecords(options: LinkPassOptions): Promise<void> {
  const { store, tenant } = options
  if (!tenant) return
  const connectors = [...options.connectors]
  const rules = options.personRules ?? []

  for (const gone of options.deleted ?? []) {
    const ref = toRef(gone)
    await store.clearLinks(tenant, ref, 'url')
    await store.clearLinks(tenant, ref, 'key')
    for (const rule of rules) await linkPerson(options, ref, rule, undefined)
  }

  for (const record of options.records) {
    const ref = toRef(record)
    await store.clearLinks(tenant, ref, 'url')
    await store.clearLinks(tenant, ref, 'key')
    if (!record.deleted && record.text) {
      const mentions = findMentions(ref, record.text, connectors)
      if (mentions.length > 0) await store.putLinks(tenant, mentions)
    }
    for (const rule of rules) {
      const person = !record.deleted && record.shared?.type === 'person' ? record.shared : undefined
      await linkPerson(
        options,
        ref,
        rule,
        person ? rule.key(person, record) || undefined : undefined,
      )
    }
  }
}

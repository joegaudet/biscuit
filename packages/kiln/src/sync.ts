import { isArray, isPlainObject, isString } from '@sindresorhus/is'
import type {
  Change,
  MirrorRecord,
  RecordRef,
  SyncContext,
  SyncPage,
  SyncResource,
} from '@biscuit-ts/core'
import {
  derive,
  derivedLinkViews,
  listsSetting,
  maxPagesSetting,
  reposSetting,
  type Derived,
} from './derive.js'
import { graphqlCall } from './load.js'
import { CONNECTOR, linkRecord, stackRecord } from './mapping.js'

export interface KilnSyncOptions {
  readonly baseUrl?: string
  readonly appUrl?: string
}

/** Seconds between two reads of the lists. Kiln reads each 60 s, while its window shows. */
export const STACKS_POLL_SECONDS = 300
/** Seconds between two reads of links.json. Kiln reads a repo again after 15 minutes. */
export const LINKS_POLL_SECONDS = 900

/** The ids that the last pass wrote. The next pass deletes the ones that are gone. */
function previousIds(cursor: string | undefined): string[] {
  if (!cursor) return []
  try {
    const value: unknown = JSON.parse(cursor)
    const ids = isPlainObject(value) ? value['ids'] : undefined
    return isArray(ids) ? ids.filter(id => isString(id)) : []
  } catch {
    return []
  }
}

/**
 * One whole pass as one page: an upsert for each record, and a delete for each id of the last
 * pass that `keep` does not hold. The cursor of the next poll is the list of ids.
 */
function page(
  type: string,
  records: readonly MirrorRecord[],
  cursor: string | undefined,
  keep: (id: string) => boolean,
): SyncPage {
  const ids = new Set(records.map(record => record.id))
  const changes: Change[] = records.map(record => ({ op: 'upsert', record }))
  for (const id of previousIds(cursor)) {
    if (ids.has(id)) continue
    if (keep(id)) ids.add(id)
    else changes.push({ op: 'delete', ref: { connector: CONNECTOR, type, id } })
  }
  return { changes, done: true, nextPoll: JSON.stringify({ ids: [...ids].sort() }) }
}

/**
 * The two sync resources. Kiln has no server and sends no event, so both are polls. Each pass
 * derives each record again from GitHub, in one page.
 */
export function kilnSync(options: KilnSyncOptions = {}): readonly SyncResource[] {
  const read = (context: SyncContext, withLinks: boolean): Promise<Derived> => {
    const maxPages = maxPagesSetting(context.settings)
    return derive(graphqlCall(context, options.baseUrl), {
      lists: listsSetting(context.settings),
      withLinks,
      // The plan items do not show the restack need, so that query is left out.
      restack: !withLinks,
      repos: reposSetting(context.settings),
      ...(maxPages === undefined ? {} : { maxPages }),
      ...(options.appUrl === undefined ? {} : { appUrl: options.appUrl }),
    })
  }
  const stackRecords = (context: SyncContext, derived: Derived): MirrorRecord[] => {
    const singles = context.settings['mirrorSingles'] === true
    return derived.stacks.filter(stack => singles || stack.kind !== 'single').map(stackRecord)
  }
  const find = (records: readonly MirrorRecord[], ref: RecordRef) =>
    records.find(record => record.id === ref.id)

  return [
    {
      name: 'stacks',
      types: ['stack'],
      pollSeconds: STACKS_POLL_SECONDS,
      async pull(context, cursor) {
        const derived = await read(context, false)
        // A list that is not whole proves nothing about a stack that is not in it.
        return page('stack', stackRecords(context, derived), cursor, () => derived.partial)
      },
      async fetch(context, ref) {
        return find(stackRecords(context, await read(context, false)), ref)
      },
    },
    {
      name: 'links',
      types: ['link'],
      pollSeconds: LINKS_POLL_SECONDS,
      async pull(context, cursor) {
        const derived = await read(context, true)
        // A repo whose read failed keeps its items until a read works.
        const failed = [...(derived.links ?? [])]
          .filter(([, links]) => links.state === 'error')
          .map(([repo]) => `${repo.toLowerCase()}:`)
        return page('link', derivedLinkViews(derived).map(linkRecord), cursor, id =>
          failed.some(prefix => id.startsWith(prefix)),
        )
      },
      async fetch(context, ref) {
        return find(derivedLinkViews(await read(context, true)).map(linkRecord), ref)
      },
    },
  ]
}

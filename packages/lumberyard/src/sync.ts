// Sync. Lumberyard sends no webhooks, and an agent token cannot join a Dovetail room. So the
// connector polls. `GET /api/threads` and `GET /api/documents` have no `since` filter and no
// pages: each poll reads the whole list. The store drops an upsert that changes nothing.
//
// Nothing is deleted in Lumberyard: a thread and a note cannot be deleted
// (server/src/writes.ts, `#delete`), and a deleted comment stays, with `deleted: true`.
import { isPlainObject, isString } from '@sindresorhus/is'
import {
  isBiscuitError,
  type Change,
  type MirrorRecord,
  type RecordRef,
  type SyncContext,
  type SyncResource,
} from '@biscuit-ts/core'
import { documentsToRecords, threadsToRecords, type RecordOptions } from './records.js'

/** The default seconds between two polls of a list. */
export const DEFAULT_POLL_SECONDS = 300

function options(context: SyncContext): RecordOptions {
  const { baseUrl, org } = context.connection.meta
  return {
    ...(isString(baseUrl) ? { appUrl: baseUrl } : {}),
    ...(isString(org) ? { org } : {}),
  }
}

const upserts = (records: readonly MirrorRecord[]): Change[] =>
  records.map(record => ({ op: 'upsert', record }))

const same = (record: MirrorRecord, target: RecordRef): boolean =>
  record.type === target.type && record.id === target.id

export function syncResources(pollSeconds = DEFAULT_POLL_SECONDS): readonly SyncResource[] {
  const threads: SyncResource = {
    name: 'threads',
    types: ['thread', 'comment', 'user'],
    pollSeconds,
    async pull(context) {
      const { data } = await context.http.request({ url: '/api/threads' })
      return { changes: upserts(threadsToRecords(data, options(context))), done: true }
    },
    async fetch(context, target) {
      // No route reads one thread, one comment or one user. The list of the page is the
      // smallest read. The mirror knows the page of a thread and of a comment, not of a user.
      const known = target.type === 'user' ? undefined : await context.record(target)
      const page = isPlainObject(known?.data) ? known.data.page : undefined
      const { data } = await context.http.request({
        url: '/api/threads',
        ...(isString(page) && page !== '' ? { query: { page } } : {}),
      })
      return threadsToRecords(data, options(context)).find(record => same(record, target))
    },
  }

  const documents: SyncResource = {
    name: 'documents',
    types: ['document', 'user'],
    pollSeconds,
    async pull(context) {
      const { data } = await context.http.request({ url: '/api/documents' })
      return { changes: upserts(documentsToRecords(data, options(context))), done: true }
    },
    async fetch(context, target) {
      if (target.type !== 'document') {
        // No route reads one user. The list of the notes includes each owner.
        const { data } = await context.http.request({ url: '/api/documents' })
        return documentsToRecords(data, options(context)).find(record => same(record, target))
      }
      try {
        const { data } = await context.http.request({
          url: `/api/documents/${encodeURIComponent(target.id)}`,
        })
        return documentsToRecords(data, options(context)).find(record => same(record, target))
      } catch (error) {
        if (isBiscuitError(error, 'UPSTREAM') && error.status === 404) return undefined
        throw error
      }
    },
  }

  return [threads, documents]
}

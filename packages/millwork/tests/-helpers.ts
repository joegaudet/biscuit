// Shared set-up: fixtures, a mirror in memory and a real WarpDrive store with no Ember app.
//
// SOURCE of the fixtures:
// - The Linear records come from the record functions of `@biscuit-ts/linear` (`issueRecord`,
//   `commentRecord`, `userRecord`, …) over the objects of `packages/linear/tests/fixtures.ts`.
//   Those objects are hand-made from the Linear GraphQL schema. None is a recording.
// - Linear has no thread and no repo. `threadRecord` and `repoRecord` here are hand-made from
//   the `Thread` and `Repo` types of `@biscuit-ts/core`, with a made-up connector `chat`/`forge`.
import {
  memoryStore,
  type Connection,
  type MirrorRecord,
  type StoredRecord,
} from '@biscuit-ts/core'
import {
  commentRecord,
  issueRecord,
  projectRecord,
  teamRecord,
  toComment,
  toIssue,
  toProject,
  toTeam,
  toUser,
  userRecord,
} from '@biscuit-ts/linear'
import { useRecommendedStore, type Store } from '@warp-drive/core'
import { setupSignals } from '@warp-drive/core/configure'
import { JSONAPICache } from '@warp-drive/json-api'

import * as linearFixtures from '../../linear/tests/fixtures.js'
import {
  biscuitHandler,
  registerBiscuitSchemas,
  type BiscuitRecordsClient,
  type HandlerOptions,
  type RegisterOptions,
} from '../src/index.js'

export const TENANT = 'tenant-1'

export const users = [linearFixtures.ada, linearFixtures.grace, linearFixtures.bot].map(user =>
  userRecord(toUser(user)),
)
export const issues = linearFixtures.issues.map(issue => issueRecord(toIssue(issue)))
export const comments = linearFixtures.comments.map(comment => commentRecord(toComment(comment)))
export const project = projectRecord(toProject(linearFixtures.projectApollo))
export const team = teamRecord(toTeam(linearFixtures.teamEng))

/** Hand-made from the `Thread` type of core. */
export const threadRecord: MirrorRecord = {
  connector: 'chat',
  type: 'thread',
  id: 'C1:1700000000.000100',
  data: { channel: 'C1', ts: '1700000000.000100', reply_count: 2 },
  url: 'https://chat.example.com/C1/p1700000000000100',
  title: 'Deploy on Friday?',
  updatedAt: '2026-11-20T12:00:00.000Z',
  scope: 'C1',
  shared: {
    type: 'thread',
    title: 'Deploy on Friday?',
    container: 'C1',
    author: { connector: 'chat', type: 'user', id: 'U1' },
    startedAt: '2026-11-20T11:00:00.000Z',
    resolved: false,
  },
}
/** Hand-made from the `Person` type of core. The author of `threadRecord`. */
export const chatUser: MirrorRecord = {
  connector: 'chat',
  type: 'user',
  id: 'U1',
  data: { id: 'U1', real_name: 'Lin Chat' },
  title: 'Lin Chat',
  shared: { type: 'person', name: 'Lin Chat', handle: 'lin' },
}
/** Hand-made from the `Repo` type of core. */
export const repoRecord: MirrorRecord = {
  connector: 'forge',
  type: 'repository',
  id: 'acme/web',
  data: { id: 99, full_name: 'acme/web', type: 'public' },
  url: 'https://forge.example.com/acme/web',
  title: 'acme/web',
  updatedAt: '2026-11-21T12:00:00.000Z',
  scope: 'acme/web',
  shared: {
    type: 'repo',
    name: 'web',
    fullName: 'acme/web',
    description: 'The web app.',
    private: true,
    defaultBranch: 'main',
  },
}
/** Hand-made from the `WorkItem` type of core: a work item with a repo and two assignees. */
export const pullRequest: MirrorRecord = {
  connector: 'forge',
  type: 'pull_request',
  id: 'acme/web#7',
  data: { number: 7, title: 'Add SSO', draft: false },
  url: 'https://forge.example.com/acme/web/pull/7',
  title: 'Add SSO',
  updatedAt: '2026-11-22T12:00:00.000Z',
  scope: 'acme/web',
  shared: {
    type: 'work-item',
    kind: 'pull-request',
    title: 'Add SSO',
    key: '#7',
    state: 'open',
    repo: { connector: 'forge', type: 'repository', id: 'acme/web' },
    assignees: [
      { connector: 'linear', type: 'user', id: 'user-ada' },
      { connector: 'linear', type: 'user', id: 'user-grace' },
    ],
    createdAt: '2026-11-22T10:00:00.000Z',
  },
}

/** Hand-made from the `CalendarEvent` type of core: one changed instance of a weekly series. */
export const eventRecord: MirrorRecord = {
  connector: 'cal',
  type: 'event',
  id: 'standup/20261124',
  data: { etag: '"7"' },
  url: 'https://cal.example.com/e/standup',
  title: 'Standup',
  updatedAt: '2026-11-23T12:00:00.000Z',
  scope: 'cal-team',
  shared: {
    type: 'event',
    title: 'Standup',
    start: '2026-11-24T17:30:00Z',
    end: '2026-11-24T17:45:00Z',
    timeZone: 'America/Vancouver',
    status: 'confirmed',
    transparency: 'busy',
    meetingUrl: 'https://meet.example.com/standup',
    organizer: { name: 'Ada', email: 'ada@example.com' },
    attendees: [{ email: 'grace@example.com', response: 'accepted', role: 'required' }],
    calendar: { connector: 'cal', type: 'calendar', id: 'cal-team' },
    uid: 'standup@example.com',
    series: { connector: 'cal', type: 'event', id: 'standup' },
    occurrenceId: '2026-11-24T17:00:00Z',
  },
}

export const everything: MirrorRecord[] = [
  ...users,
  ...issues,
  ...comments,
  project,
  team,
  threadRecord,
  chatUser,
  repoRecord,
  pullRequest,
]

/** What the store adds to a record of a connector. */
export function stored(record: MirrorRecord): StoredRecord {
  return {
    ...record,
    tenant: TENANT,
    connectionId: `conn-${record.connector}`,
    syncedAt: '2026-11-25T00:00:00.000Z',
  }
}

/** The memory store of core with each fixture, and a client over it. */
export async function mirror(records: readonly MirrorRecord[] = everything) {
  const store = memoryStore()
  const connections = new Map<string, Connection>()
  for (const connector of new Set(records.map(record => record.connector))) {
    connections.set(
      connector,
      await store.createConnection(
        {
          id: `conn-${connector}`,
          tenant: TENANT,
          connector,
          kind: 'install',
          account: 'acme',
          status: 'live',
          scopes: [],
          meta: {},
        },
        {},
      ),
    )
  }
  const upsert = async (record: MirrorRecord) => {
    await store.applyChanges(connections.get(record.connector) as Connection, [
      { op: 'upsert', record },
    ])
    return (await store.getRecord(TENANT, record)) as StoredRecord
  }
  for (const record of records) await upsert(record)
  const calls: string[] = []
  const client: BiscuitRecordsClient = {
    query: query => {
      calls.push(`query ${JSON.stringify(query)}`)
      return store.query(TENANT, query, {})
    },
    records: {
      get: ref => {
        calls.push(`get ${ref.connector}:${ref.type}:${ref.id}`)
        return store.getRecord(TENANT, ref)
      },
      links: ref => {
        calls.push(`links ${ref.connector}:${ref.type}:${ref.id}`)
        return store.links(TENANT, ref)
      },
    },
  }
  return { store, client, calls, upsert }
}

// WarpDrive takes its signals from the framework. These hooks count each notify, so a test can
// see that a change of the cache tells the fields. They do not render: the Ember test app does.
export const signals = { notified: 0 }
setupSignals(() => ({
  createSignal: () => ({}),
  consumeSignal: () => {},
  notifySignal: () => {
    signals.notified += 1
  },
  createMemo: <F>(_object: object, _key: string | symbol, fn: () => F) => fn,
  willSyncFlushWatchers: () => false,
}))

/** A real Polaris-mode store with the JSON:API cache and the Biscuit handler. */
export function warpDrive(
  client: BiscuitRecordsClient,
  options: RegisterOptions & HandlerOptions = {},
): Store {
  const AppStore = useRecommendedStore({
    cache: JSONAPICache,
    handlers: [biscuitHandler(client, options)],
    schemas: [],
  })
  const store = new AppStore()
  registerBiscuitSchemas(store, options)
  return store
}

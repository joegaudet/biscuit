// A real Dovetail server core in the test process (`inPageServer`), and clients that speak the
// real protocol over its in-page transport. No network.
import type { Change, Connector, MirrorRecord, Policy, Visibility } from '@biscuit-ts/core'
import { harness, type Harness } from '@biscuit-ts/test-support'
import type { ClientTransport, ServerMessage } from '@dovetail-ts/protocol'
import {
  createDovetailServer,
  inPageServer,
  MemoryServerBus,
  type DovetailServer,
  type InPageServer,
} from '@dovetail-ts/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authorizeRoom, liveMirror, roomName, type LiveMirror } from '../src/index.js'

const tracker: Connector = {
  id: 'tracker',
  name: 'Tracker',
  baseUrl: 'https://api.tracker.test',
  auth: [
    {
      type: 'token',
      kind: 'install',
      label: 'Key',
      secrets: [],
      identify: async () => ({ account: 'a' }),
    },
  ],
  actions: [],
  types: [
    { name: 'pull_request', title: 'Pull request', shared: 'work-item' },
    { name: 'label', title: 'Label' },
  ],
}

function pull(id: string, extra: Partial<MirrorRecord> = {}): MirrorRecord {
  return {
    connector: 'tracker',
    type: 'pull_request',
    id,
    data: { id: Number(id), type: 'pr', title: `PR ${id}`, draft: false },
    url: `https://tracker.test/pulls/${id}`,
    title: `PR ${id}`,
    text: `PR ${id}`,
    updatedAt: '2026-12-11T10:00:00.000Z',
    scope: 'acme/app',
    shared: { type: 'work-item', title: `PR ${id}`, state: 'open', kind: 'pull-request' },
    ...extra,
  }
}
const upsert = (record: MirrorRecord): Change => ({ op: 'upsert', record })
const ref = (id: string) => ({ connector: 'tracker', type: 'pull_request', id })

interface TestUser {
  id: string
  tenant: string
  scopes?: Visibility['scopes']
  refuse?: boolean
}
const USERS: Record<string, TestUser> = {
  ada: { id: 'ada', tenant: 'tenant-1' },
  scoped: { id: 'scoped', tenant: 'tenant-1', scopes: { tracker: ['acme/app'] } },
  other: { id: 'other', tenant: 'tenant-1', scopes: { tracker: ['acme/other'] } },
  refused: { id: 'refused', tenant: 'tenant-1', refuse: true },
  mallory: { id: 'mallory', tenant: 'tenant-2' },
}

// The policy of the host app: the claims of the caller say what it can see.
const policy: Policy = {
  approveWrite: () => ({ decision: 'run' }),
  filterQuery: (_query, caller) => {
    const user = USERS[caller.userId ?? '']
    if (!user || user.refuse) return 'refuse'
    return user.scopes ? { scopes: user.scopes } : {}
  },
}

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop()
})

async function client(connect: () => ClientTransport, token: string | undefined) {
  const transport = connect()
  const inbox: ServerMessage[] = []
  const waiters: ((message: ServerMessage) => void)[] = []
  transport.onMessage(message => {
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else inbox.push(message)
  })
  await transport.open()
  const next = () =>
    new Promise<ServerMessage>((resolve, reject) => {
      const message = inbox.shift()
      if (message) return resolve(message)
      waiters.push(resolve)
      setTimeout(() => reject(new Error('no message')), 500)
    })
  transport.send({ type: 'hello', versions: [1], ...(token === undefined ? {} : { token }) })
  const welcome = await next()
  let requests = 0
  return {
    welcome,
    next,
    send: transport.send.bind(transport),
    async join(room: string) {
      transport.send({ type: 'join', id: `j${++requests}`, room })
      return next()
    },
    /** True when no message arrives in a short time. */
    async quiet() {
      await new Promise(resolve => setTimeout(resolve, 40))
      return inbox.length === 0
    },
  }
}

interface World {
  h: Harness
  page: InPageServer<TestUser>
  mirror: LiveMirror
  errors: unknown[]
}

async function world(options: Parameters<typeof liveMirror>[2] = {}): Promise<World> {
  const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
  const errors: unknown[] = []
  const page = inPageServer<TestUser>({
    authenticate: token => USERS[token ?? ''] ?? null,
    authorize: authorizeRoom<TestUser>(h.biscuit, {
      policy,
      caller: user => ({ tenant: user.tenant, userId: user.id }),
    }),
    onWarning: () => undefined,
  })
  const mirror = liveMirror(h.biscuit, page.server, {
    debounceMs: 0,
    onError: error => errors.push(error),
    ...options,
  })
  cleanup.push(() => {
    mirror.stop()
    page.server.close()
  })
  return { h, page, mirror, errors }
}

const ROOM = roomName('tenant-1', 'tracker', 'acme/app')

describe('liveMirror with a real Dovetail server', () => {
  it('sends a record change to a subscribed client as an upsert', async () => {
    const { h, page, errors } = await world()
    const ada = await client(page.connect, 'ada')
    expect(await ada.join(ROOM)).toMatchObject({ type: 'ack' })

    await h.biscuit.apply(h.connection, [upsert(pull('42'))])
    const feed = await ada.next()
    expect(feed).toMatchObject({ type: 'feed', room: ROOM })
    expect(feed.type === 'feed' && feed.ops).toEqual([
      {
        op: 'upsert',
        document: {
          data: [
            {
              type: 'biscuit-tracker-pull-request',
              id: '42',
              attributes: {
                nativeId: 42,
                nativeType: 'pr',
                title: 'PR 42',
                draft: false,
                url: 'https://tracker.test/pulls/42',
                updatedAt: '2026-12-11T10:00:00.000Z',
              },
            },
            {
              type: 'biscuit-work-item',
              id: 'tracker:pull_request:42',
              attributes: {
                url: 'https://tracker.test/pulls/42',
                title: 'PR 42',
                updatedAt: '2026-12-11T10:00:00.000Z',
                state: 'open',
                kind: 'pull-request',
                // Each optional field of a work item that this record does not have.
                body: null,
                key: null,
                stateLabel: null,
                author: null,
                assignees: null,
                repo: null,
                labels: null,
                createdAt: null,
                closedAt: null,
                connector: 'tracker',
                nativeType: 'pull_request',
                nativeId: '42',
              },
            },
          ],
        },
      },
    ])
    expect(errors).toEqual([])
  })

  it('sends a delete to a subscribed client as a remove of each resource', async () => {
    const { h, page } = await world()
    const ada = await client(page.connect, 'ada')
    await ada.join(ROOM)
    await h.biscuit.apply(h.connection, [upsert(pull('42'))])
    await ada.next()

    await h.biscuit.apply(h.connection, [{ op: 'delete', ref: ref('42') }])
    const ops = [await ada.next(), await ada.next()].flatMap(message =>
      message.type === 'feed' ? message.ops : [],
    )
    expect(ops).toEqual([
      { op: 'delete', ref: { type: 'biscuit-tracker-pull-request', id: '42' } },
      { op: 'delete', ref: { type: 'biscuit-work-item', id: 'tracker:pull_request:42' } },
    ])
  })

  it('sends a delete after a restart to the room of the scope, and not to a sibling room', async () => {
    const { h, page, mirror } = await world()
    const SIBLING = roomName('tenant-1', 'tracker', 'acme/other')
    await h.biscuit.apply(h.connection, [
      upsert(pull('42')),
      upsert(pull('43', { scope: 'acme/other' })),
    ])
    // The restart: the first mirror goes, with its memory of where each record went.
    mirror.stop()
    const fresh = liveMirror(h.biscuit, page.server, { debounceMs: 0 })
    cleanup.push(() => fresh.stop())

    const ada = await client(page.connect, 'ada')
    await ada.join(ROOM)
    const sibling = await client(page.connect, 'ada')
    await sibling.join(SIBLING)
    const all = await client(page.connect, 'ada')
    await all.join(roomName('tenant-1', 'tracker'))
    // A join sends the state of the room. Read it, so only the delete is left.
    const drain = async (who: typeof ada) => {
      while (!(await who.quiet())) await who.next()
    }
    await Promise.all([drain(ada), drain(sibling), drain(all)])

    await h.biscuit.apply(h.connection, [{ op: 'delete', ref: ref('42') }])
    const ops = [await ada.next(), await ada.next()].flatMap(message =>
      message.type === 'feed' ? message.ops : [],
    )
    expect(ops).toEqual([
      { op: 'delete', ref: { type: 'biscuit-tracker-pull-request', id: '42' } },
      { op: 'delete', ref: { type: 'biscuit-work-item', id: 'tracker:pull_request:42' } },
    ])
    expect(await sibling.quiet()).toBe(true)
    expect(await all.quiet()).toBe(true)
    expect(fresh.stats.removed).toBe(2)
  })

  it('falls back to its memory for an event with no removed list', async () => {
    const removes: string[] = []
    const listeners: Parameters<Harness['biscuit']['onChange']>[0][] = []
    const { h } = await world()
    const mirror = liveMirror(
      {
        connectors: h.biscuit.connectors,
        onChange: listener => {
          listeners.push(listener)
          return () => undefined
        },
      },
      { publish: () => undefined, remove: room => void removes.push(room) },
      { debounceMs: 0 },
    )
    const record = {
      ...pull('1'),
      tenant: 'tenant-1',
      connectionId: h.connection.id,
      syncedAt: '2026-12-11T10:00:00.000Z',
    }
    const event = { tenant: 'tenant-1', connection: h.connection }
    await listeners[0]!({ ...event, records: [record], deleted: [] })
    // An event built by hand, as an older runtime sent it: `deleted` only.
    await listeners[0]!({ ...event, records: [], deleted: [ref('1')] })
    expect(removes).toEqual([ROOM, ROOM])
    // With no memory and no `removed`, the delete goes to each room the mirror knows.
    await listeners[0]!({ ...event, records: [], deleted: [ref('2')] })
    expect([...new Set(removes.slice(2))].sort()).toEqual(
      [roomName('tenant-1', 'tracker'), ROOM].sort(),
    )
    mirror.stop()
  })

  it('asks biscuit.visibility when authorizeRoom gets no policy option', async () => {
    const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
    const authorize = authorizeRoom<TestUser>(h.biscuit, {
      caller: user => ({ tenant: user.tenant, userId: user.id }),
    })
    const errors: unknown[] = []
    expect(await authorize(USERS.ada!, ROOM, 'join')).toBe(true)
    expect(await authorize(USERS.scoped!, ROOM, 'join')).toBe(true)
    expect(await authorize(USERS.other!, ROOM, 'join')).toBe(false)
    expect(await authorize(USERS.mallory!, ROOM, 'join')).toBe(false)
    // A refusal of the policy is a plain "no": `onError` does not get it.
    const refusing = authorizeRoom<TestUser>(h.biscuit, {
      caller: user => ({ tenant: user.tenant, userId: user.id }),
      onError: error => errors.push(error),
    })
    expect(await refusing(USERS.refused!, ROOM, 'join')).toBe(false)
    expect(errors).toEqual([])
    // The same answer as a query of that caller.
    await expect(
      h.biscuit.query({ connectors: ['tracker'] }, { tenant: 'tenant-1', userId: 'refused' }),
    ).rejects.toMatchObject({ code: 'REFUSED' })
  })

  it('refuses a caller that the policy does not let see the room', async () => {
    const { h, page } = await world()
    for (const token of ['mallory', 'refused', 'other', undefined, 'nobody']) {
      const who = await client(page.connect, token)
      if (who.welcome.type !== 'welcome') {
        // An unknown token does not get past `authenticate`.
        expect(who.welcome).toMatchObject({ type: 'error', code: 'unauthorized' })
        continue
      }
      expect(await who.join(ROOM), String(token)).toMatchObject({
        type: 'error',
        code: 'forbidden',
      })
      await h.biscuit.apply(h.connection, [upsert(pull('7'))])
      expect(await who.quiet(), String(token)).toBe(true)
    }
    // The scoped user can join its scope, and not the room of the records with no scope.
    const scoped = await client(page.connect, 'scoped')
    expect(await scoped.join(ROOM)).toMatchObject({ type: 'ack' })
    expect(await scoped.join(roomName('tenant-1', 'tracker'))).toMatchObject({ code: 'forbidden' })
    expect(await scoped.join('biscuit/tenant-1/tracker')).toMatchObject({ code: 'forbidden' })
    expect(await scoped.join('notes:1')).toMatchObject({ code: 'forbidden' })
  })

  it('never lets a client write to a Biscuit room', async () => {
    const { page } = await world()
    const ada = await client(page.connect, 'ada')
    const watcher = await client(page.connect, 'ada')
    await ada.join(ROOM)
    await watcher.join(ROOM)
    ada.send({
      type: 'write',
      id: 'w1',
      room: ROOM,
      op: {
        op: 'upsert',
        document: { data: { type: 'biscuit-work-item', id: 'forged', attributes: { title: 'x' } } },
      },
    })
    expect(await ada.next()).toMatchObject({ type: 'error', code: 'forbidden' })
    expect(await watcher.quiet()).toBe(true)
  })

  it('sends nothing to the room of another tenant', async () => {
    const { h, page } = await world()
    const second = await h.store.createConnection(
      {
        id: 'c-t2',
        tenant: 'tenant-2',
        connector: 'tracker',
        kind: 'install',
        account: 'b',
        status: 'live',
        scopes: [],
        meta: {},
      },
      { accessToken: 'fake-token-of-tenant-2' },
    )
    const ada = await client(page.connect, 'ada')
    const mallory = await client(page.connect, 'mallory')
    const theirs = roomName('tenant-2', 'tracker', 'acme/app')
    expect(await ada.join(ROOM)).toMatchObject({ type: 'ack' })
    expect(await mallory.join(theirs)).toMatchObject({ type: 'ack' })
    expect(await ada.join(theirs)).toMatchObject({ code: 'forbidden' })

    await h.biscuit.apply(h.connection, [upsert(pull('1'))])
    expect(await ada.next()).toMatchObject({ type: 'feed', room: ROOM })
    expect(await mallory.quiet()).toBe(true)

    await h.biscuit.apply(second, [upsert(pull('2'))])
    expect(await mallory.next()).toMatchObject({ type: 'feed', room: theirs })
    expect(await ada.quiet()).toBe(true)
  })

  it('puts a record with no scope in the "all" room', async () => {
    const { h, page } = await world()
    const ada = await client(page.connect, 'ada')
    await ada.join(roomName('tenant-1', 'tracker'))
    await h.biscuit.apply(h.connection, [
      upsert({ connector: 'tracker', type: 'label', id: 'bug', data: 'Bug' }),
    ])
    const feed = await ada.next()
    expect(feed.type === 'feed' && feed.ops).toEqual([
      {
        op: 'upsert',
        document: {
          data: [{ type: 'biscuit-tracker-label', id: 'bug', attributes: { value: 'Bug' } }],
        },
      },
    ])
  })
})

describe('batching and error isolation', () => {
  it('collects a burst into one publish for each room, with the last state of a record', async () => {
    vi.useFakeTimers()
    cleanup.push(() => vi.useRealTimers())
    const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
    const calls: { room: string; ids: string[] }[] = []
    const removes: unknown[] = []
    const mirror = liveMirror(
      h.biscuit,
      {
        publish: (room, document) =>
          calls.push({
            room,
            ids: document.data.map(
              item => `${item.type}/${item.id}/${String(item.attributes?.title)}`,
            ),
          }),
        remove: (room, target) => removes.push([room, target.type]),
      },
      {
        debounceMs: 100,
        resource: record => ({
          type: 'pr',
          id: record.id,
          attributes: { title: record.title ?? '' },
        }),
      },
    )
    cleanup.push(() => mirror.stop())
    await h.biscuit.apply(h.connection, [upsert(pull('1')), upsert(pull('2'))])
    await h.biscuit.apply(h.connection, [upsert(pull('1', { title: 'Renamed' }))])
    await h.biscuit.apply(h.connection, [upsert(pull('3', { scope: 'acme/other' }))])
    await h.biscuit.apply(h.connection, [upsert(pull('4'))])
    await h.biscuit.apply(h.connection, [{ op: 'delete', ref: ref('4') }])
    expect(calls).toEqual([])
    await vi.advanceTimersByTimeAsync(99)
    expect(calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toEqual([
      { room: ROOM, ids: ['pr/2/PR 2', 'pr/1/Renamed'] },
      { room: roomName('tenant-1', 'tracker', 'acme/other'), ids: ['pr/3/PR 3'] },
    ])
    expect(removes).toEqual([[ROOM, 'pr']])
    expect(mirror.stats).toEqual({ published: 3, removed: 1, errors: 0 })
  })

  it('splits a large burst by `maxBatch`, and flush() sends at once', async () => {
    const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
    const sizes: number[] = []
    const mirror = liveMirror(
      h.biscuit,
      { publish: (_room, document) => sizes.push(document.data.length), remove: () => undefined },
      { debounceMs: 10_000, maxBatch: 4 },
    )
    cleanup.push(() => mirror.stop())
    await h.biscuit.apply(
      h.connection,
      [1, 2, 3, 4, 5].map(id => upsert(pull(String(id)))),
    )
    expect(sizes).toEqual([])
    await mirror.flush()
    // Five records give ten resources: native and shared.
    expect(sizes).toEqual([4, 4, 2])
  })

  it('moves a record out of its old room when its scope changes', async () => {
    const { h, page } = await world()
    const ada = await client(page.connect, 'ada')
    await ada.join(ROOM)
    await h.biscuit.apply(h.connection, [upsert(pull('1'))])
    await ada.next()
    await h.biscuit.apply(h.connection, [upsert(pull('1', { scope: 'acme/secret' }))])
    const first = await ada.next()
    expect(first.type === 'feed' && first.ops[0]).toMatchObject({ op: 'delete' })
  })

  it('does not break the sync when Dovetail or a mapping fails', async () => {
    const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
    const errors: { message: string; phase: string }[] = []
    const mirror = liveMirror(
      h.biscuit,
      {
        publish() {
          throw new Error('dovetail is down')
        },
        remove() {
          throw new Error('dovetail is down')
        },
      },
      {
        debounceMs: 0,
        room: (record, tenant) => {
          if (record.id === 'bad') throw new Error('no room')
          return roomName(tenant, record.connector, record.scope)
        },
        onError: (error, context) => {
          errors.push({ message: (error as Error).message, phase: context.phase })
          throw new Error('the handler is broken too')
        },
      },
    )
    cleanup.push(() => mirror.stop())
    await expect(
      h.biscuit.apply(h.connection, [upsert(pull('1')), upsert(pull('bad'))]),
    ).resolves.toBeUndefined()
    await expect(
      h.biscuit.apply(h.connection, [{ op: 'delete', ref: ref('1') }]),
    ).resolves.toBeUndefined()
    expect(await h.store.getRecord('tenant-1', ref('bad'))).toBeDefined()
    expect(errors).toEqual([
      { message: 'no room', phase: 'map' },
      // The batch failed, so each of the two resources was tried alone.
      { message: 'dovetail is down', phase: 'publish' },
      { message: 'dovetail is down', phase: 'publish' },
      { message: 'dovetail is down', phase: 'remove' },
      { message: 'dovetail is down', phase: 'remove' },
    ])
    expect(mirror.stats.errors).toBe(5)
  })

  it('reports a room name that Dovetail refuses, and goes on', async () => {
    const { h, page, errors, mirror } = await world({
      room: (record, tenant) =>
        record.id === 'long'
          ? `biscuit/${tenant}/tracker:${'x'.repeat(300)}`
          : roomName(tenant, 'tracker', record.scope),
    })
    const ada = await client(page.connect, 'ada')
    await ada.join(ROOM)
    await h.biscuit.apply(h.connection, [upsert(pull('long')), upsert(pull('9'))])
    expect(await ada.next()).toMatchObject({ type: 'feed', room: ROOM })
    expect(errors).toHaveLength(2)
    expect(String(errors[0])).toContain('is longer than 256')

    // One resource that Dovetail refuses (NaN is not JSON) does not hold back the others.
    await h.biscuit.apply(h.connection, [
      upsert(pull('10')),
      upsert(pull('11', { data: { size: Number.NaN } as never, shared: undefined })),
    ])
    const feeds = [await ada.next(), await ada.next()]
    expect(feeds.every(feed => feed.type === 'feed')).toBe(true)
    expect(mirror.stats).toMatchObject({ published: 4, errors: 3 })
  })

  it('stops', async () => {
    const { h, page, mirror } = await world()
    const ada = await client(page.connect, 'ada')
    await ada.join(ROOM)
    mirror.stop()
    await h.biscuit.apply(h.connection, [upsert(pull('1'))])
    expect(await ada.quiet()).toBe(true)
  })
})

describe('a worker process with a bus and no listen()', () => {
  it('relays a publish of the worker server to a client of the web server', async () => {
    const bus = new MemoryServerBus()
    const h = await harness(tracker, { policy, connection: { kind: 'install', account: 'a' } })
    // The web process: it has the clients.
    const web = inPageServer<TestUser>({
      bus,
      authenticate: token => USERS[token ?? ''] ?? null,
      authorize: authorizeRoom<TestUser>(h.biscuit, {
        policy,
        caller: user => ({ tenant: user.tenant, userId: user.id }),
      }),
      onWarning: () => undefined,
    })
    // The worker process: a server with the same bus. It accepts no connection.
    const worker: DovetailServer = createDovetailServer({ bus, onWarning: () => undefined })
    const mirror = liveMirror(h.biscuit, worker, { debounceMs: 0 })
    cleanup.push(() => {
      mirror.stop()
      web.server.close()
      worker.close()
    })

    const ada = await client(web.connect, 'ada')
    const mallory = await client(web.connect, 'mallory')
    await ada.join(ROOM)
    await mallory.join(roomName('tenant-2', 'tracker', 'acme/app'))

    await h.biscuit.apply(h.connection, [upsert(pull('42'))])
    const feed = await ada.next()
    expect(feed).toMatchObject({ type: 'feed', room: ROOM })
    expect(feed.type === 'feed' && feed.ops[0]).toMatchObject({
      op: 'upsert',
      document: {
        data: [{ type: 'biscuit-tracker-pull-request', id: '42' }, { type: 'biscuit-work-item' }],
      },
    })
    await h.biscuit.apply(h.connection, [{ op: 'delete', ref: ref('42') }])
    expect(await ada.next()).toMatchObject({ type: 'feed', ops: [{ op: 'delete' }] })
    expect(await mallory.quiet()).toBe(true)
  })
})

// A real WarpDrive store (Polaris mode, JSON:API cache) over the memory store of core.
import { defaultResources } from '@biscuit-ts/dovetail'
import { linear } from '@biscuit-ts/linear'
import { createClient } from '@biscuit-ts/server/client'
import { datetime as dateFnsDatetime } from '@millwork-ts/date-fns'
import { onInvalid } from '@millwork-ts/core'
import { transformations } from '@millwork-ts/warp-drive'
import { recordIdentifierFor, useRecommendedStore } from '@warp-drive/core'
import { JSONAPICache } from '@warp-drive/json-api'
import { afterEach, describe, expect, test } from 'vitest'

import {
  BiscuitDate,
  RecordNotFoundError,
  applyRemove,
  applyResources,
  applyUpsert,
  biscuitHandler,
  findRecord,
  linksOf,
  queryRecords,
  registerBiscuitSchemas,
  sharedSchemas,
  typeIndex,
  type BiscuitLink,
  type BiscuitMessage,
  type BiscuitPerson,
  type BiscuitRepo,
  type BiscuitThread,
  type BiscuitWorkItem,
} from '../src/index.js'
import {
  TENANT,
  comments,
  issues,
  mirror,
  pullRequest,
  signals,
  stored,
  threadRecord,
  users,
  warpDrive,
} from './-helpers.js'

afterEach(() => onInvalid(undefined))

describe('schemas', () => {
  test('a real store accepts the schemas from its options', () => {
    const AppStore = useRecommendedStore({
      cache: JSONAPICache,
      schemas: sharedSchemas(),
      transformations: transformations(),
    })
    const store = new AppStore()
    for (const type of ['person', 'message', 'thread', 'work-item', 'repo', 'event', 'link']) {
      expect(store.schema.hasResource({ type: `biscuit-${type}` })).toBe(true)
    }
    const fields = store.schema.fields({ type: 'biscuit-work-item' })
    expect(fields.get('state')).toMatchObject({ kind: 'field', type: 'biscuit:work-item-state' })
    expect(fields.get('closedAt')).toMatchObject({ kind: 'field', type: 'biscuit:datetime' })
    expect(fields.get('assigneeRecords')).toMatchObject({
      kind: 'hasMany',
      type: 'biscuit-person',
      options: { async: false, inverse: null, linksMode: true },
    })
    const event = store.schema.fields({ type: 'biscuit-event' })
    expect(event.get('status')).toMatchObject({ kind: 'field', type: 'biscuit:event-status' })
    expect(event.get('transparency')).toMatchObject({
      kind: 'field',
      type: 'biscuit:event-transparency',
    })
    // A start is a time, a date or a floating time, so it stays text.
    expect(event.get('start')).toMatchObject({ kind: 'field' })
    expect(event.get('start')?.type).toBeUndefined()
    expect(event.get('seriesRecord')).toMatchObject({ kind: 'belongsTo', type: 'biscuit-event' })
    expect(store.schema.fields({ type: 'biscuit-message' }).get('threadRecord')).toMatchObject({
      kind: 'belongsTo',
      options: { polymorphic: true },
    })
  })

  test('registerBiscuitSchemas takes a store or a schema service, and keeps a Transformation of the app', async () => {
    const { client } = await mirror()
    const AppStore = useRecommendedStore({ cache: JSONAPICache, schemas: [] })
    const store = new AppStore()
    const mine = transformations().find(item =>
      Object.getOwnPropertySymbols(item).some(symbol => (item as never)[symbol] === 'money'),
    )!
    const own = { ...mine, hydrate: () => 'mine' }
    store.schema.registerTransformation(own as never)
    registerBiscuitSchemas(store.schema)
    expect(store.schema.hasResource({ type: 'biscuit-repo' })).toBe(true)
    expect(store.schema.transformation({ type: 'money' } as never)).toBe(own)
    expect(store.schema.transformation({ type: 'biscuit:datetime' } as never)).toBeDefined()
    expect(client).toBeDefined()
  })
})

describe('requests', () => {
  test('a query gives typed records: dates are rich values and the state is an enum', async () => {
    const { client } = await mirror()
    const store = warpDrive(client, { sharedTypeOf: typeIndex(linear) })
    const { content } = await store.request(
      queryRecords<BiscuitWorkItem>({
        type: 'work-item',
        shared: true,
        connectors: ['linear'],
        where: { kind: 'issue' },
        order: 'updated-desc',
      }),
    )
    // Newest first, by `updatedAt` of the fixtures.
    expect(content.data.map(item => item.key)).toEqual([
      'ENG-44',
      'ENG-43',
      'ENG-42',
      'ENG-46',
      'ENG-45',
    ])
    const [plain, cancelled, , doing, done] = content.data as [
      BiscuitWorkItem,
      BiscuitWorkItem,
      BiscuitWorkItem,
      BiscuitWorkItem,
      BiscuitWorkItem,
    ]
    expect(doing.id).toBe('linear:issue:ENG-46')
    expect(doing.title).toBe('Fix login 46')
    expect(doing.state).toBe('in-progress')
    expect(doing.stateLabel).toBe('In Progress')
    expect(done.state).toBe('done')
    expect(cancelled.state).toBe('cancelled')
    expect(doing.labels).toEqual(['Bug'])
    expect(doing.connector).toBe('linear')
    expect(doing.nativeType).toBe('issue')
    expect(doing.nativeId).toBe('ENG-46')

    expect(doing.createdAt).toBeInstanceOf(BiscuitDate)
    expect(doing.createdAt?.toISOString()).toBe('2026-11-01T10:00:00.000Z')
    expect(doing.updatedAt?.getTime()).toBe(Date.parse('2026-11-11T08:00:00.000Z'))
    expect(doing.closedAt).toBeUndefined()
    expect(done.closedAt?.toISOString()).toBe('2026-11-24T08:00:00.000Z')
    // Millwork gives one value for one raw value, and the value cannot change.
    expect(doing.createdAt).toBe(doing.createdAt)
    expect(() => doing.createdAt?.setFullYear(2000)).toThrow(TypeError)
    // The record of the mirror is read-only.
    expect(() => {
      ;(doing as { title: string }).title = 'x'
    }).toThrow()

    // The ref is an attribute. The record of the ref is not loaded yet.
    expect(doing.author).toEqual({ connector: 'linear', type: 'user', id: 'user-grace' })
    expect(plain.assigneeRecords.length).toBe(0)
  })

  test('include loads the records of the refs, and the relationships resolve', async () => {
    const { client, calls } = await mirror()
    const store = warpDrive(client)
    const { content } = await store.request(
      queryRecords<BiscuitMessage>({ type: 'message', shared: true }, { include: true }),
    )
    const first = content.data.find(message => message.nativeId === 'comment-5')!
    expect(first.sentAt?.toISOString()).toBe('2026-11-15T09:00:00.000Z')
    expect(first.authorRecord?.name).toBe('Ada Lovelace')
    expect(first.authorRecord?.email).toBe('ada@example.com')
    // The thread of a Linear comment is the issue: a work item. The handler learned the type
    // from the included record.
    const thread = first.threadRecord as BiscuitWorkItem
    expect(recordIdentifierFor(thread).type).toBe('biscuit-work-item')
    expect(thread.key).toBe('ENG-42')
    // The author of the issue was a ref of the page too, so it is loaded.
    expect(thread.authorRecord?.name).toBe('Grace Hopper')
    // One query for the page, and one for each kind of ref.
    expect(calls).toEqual([
      'query {"shared":true,"type":"message"}',
      'query {"connectors":["linear"],"type":"user","ids":["user-ada","user-grace"],"limit":2}',
      'query {"connectors":["linear"],"type":"issue","ids":["ENG-42"],"limit":1}',
    ])
    // A comment with no user, and one with no issue.
    expect(
      content.data.find(message => message.nativeId === 'comment-3')?.authorRecord === null,
    ).toBe(true)
    expect(
      content.data.find(message => message.nativeId === 'comment-2')?.threadRecord === null,
    ).toBe(true)
  })

  test('a thread, a repo and a list of people', async () => {
    const { client } = await mirror()
    const store = warpDrive(client)
    const thread = (await store.request(findRecord<BiscuitThread>(threadRecord, { include: true })))
      .content.data
    expect(thread.title).toBe('Deploy on Friday?')
    expect(thread.container).toBe('C1')
    expect(thread.resolved).toBe(false)
    expect(thread.startedAt?.toISOString()).toBe('2026-11-20T11:00:00.000Z')
    expect(thread.authorRecord?.handle).toBe('lin')

    const pull = (await store.request(findRecord<BiscuitWorkItem>(pullRequest, { include: true })))
      .content.data
    expect(pull.kind).toBe('pull-request')
    expect((pull.repoRecord as BiscuitRepo).fullName).toBe('acme/web')
    expect(pull.repoRecord?.private).toBe(true)
    expect(pull.assigneeRecords.map(person => person.name)).toEqual([
      'Ada Lovelace',
      'Grace Hopper',
    ])
  })

  test('one record has one identity in each page, each request and each update', async () => {
    const { client } = await mirror()
    const store = warpDrive(client)
    const query = { type: 'work-item', shared: true, where: { kind: 'issue' }, limit: 2 } as const
    const first = (await store.request(queryRecords<BiscuitWorkItem>(query))).content
    expect(first.data.length).toBe(2)
    expect(first.links?.next).toMatch(/^biscuit:query\?q=/)
    const second = (await first.next())!
    const secondData = second.data ?? []
    expect(secondData.length).toBe(2)
    const keys = [...first.data, ...secondData].map(item => item.key)
    expect(new Set(keys).size).toBe(4)

    // The same query again fills the same list. The key order of the query does not count.
    const again = await store.request(
      queryRecords<BiscuitWorkItem>({
        limit: 2,
        where: { kind: 'issue' },
        shared: true,
        type: 'work-item',
      }),
    )
    expect(again.content.data === first.data).toBe(true)
    expect(again.content.data[0] === first.data[0]).toBe(true)
    expect(queryRecords(query).cacheOptions?.key).toBe(
      queryRecords({ limit: 2, where: { kind: 'issue' }, shared: true, type: 'work-item' }).url,
    )

    // A record of a page, of findRecord and of a live update is one object.
    const item = first.data[0]!
    const ref = { connector: item.connector, type: item.nativeType, id: item.nativeId }
    const found = (await store.request(findRecord<BiscuitWorkItem>(ref))).content.data
    expect(found === item).toBe(true)
    expect(recordIdentifierFor(item)).toMatchObject({
      type: 'biscuit-work-item',
      id: `linear:issue:${item.nativeId}`,
      lid: `@lid:biscuit-work-item-linear:issue:${item.nativeId}`,
    })
  })

  test('findRecord of a missing record rejects with NOT_FOUND', async () => {
    const { client } = await mirror()
    const store = warpDrive(client)
    const ref = { connector: 'linear', type: 'issue', id: 'ENG-999' }
    const error = await store.request(findRecord(ref)).then(
      () => undefined,
      (caught: unknown) => caught,
    )
    expect(String((error as Error).message)).toContain('linear:issue:ENG-999')
    expect(new RecordNotFoundError(ref)).toMatchObject({ status: 404, code: 'NOT_FOUND', ref })
  })

  test('linksOf gives biscuit-link records', async () => {
    const { client, store: memory } = await mirror()
    const from = { connector: 'linear', type: 'comment', id: 'comment-5' }
    const to = { connector: 'linear', type: 'issue', id: 'ENG-45' }
    await memory.putLinks(TENANT, [{ from, to, relation: 'mentions', source: 'url' }])
    const store = warpDrive(client)
    const { content } = await store.request(linksOf(to))
    expect(content.data.length).toBe(1)
    const link: BiscuitLink = content.data[0]!
    expect(link.relation).toBe('mentions')
    expect(link.from).toEqual(from)
    expect(link.fromId).toBe('linear:comment:comment-5')
    expect(link.toId).toBe('linear:issue:ENG-45')
  })

  test('another request goes to the next handler', async () => {
    const { client } = await mirror()
    const AppStore = useRecommendedStore({
      cache: JSONAPICache,
      handlers: [
        biscuitHandler(client),
        {
          request: () =>
            Promise.resolve({
              data: { type: 'biscuit-repo', id: 'x:y:z', attributes: { name: 'next' } },
            }) as never,
        },
      ],
      schemas: sharedSchemas(),
      transformations: transformations(),
    })
    const store = new AppStore()
    const { content } = await store.request<{ data: BiscuitRepo }>({
      url: '/api/other',
      method: 'GET',
    })
    expect(content.data.name).toBe('next')
  })

  test('the client of @biscuit-ts/server fits the handler', async () => {
    const { store: memory } = await mirror()
    const seen: string[] = []
    // A fake `fetch` with the answers of the server: `QueryPage`, `{ record }`, `{ links }`
    // (packages/server/README.md, "Routes"). The memory store makes the content.
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input))
      seen.push(`${init?.method} ${url.pathname}`)
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })
      if (url.pathname === '/biscuit/query') {
        return json(await memory.query(TENANT, JSON.parse(String(init?.body)), {}))
      }
      const [, , , connector = '', type = '', id = '', links] = url.pathname
        .split('/')
        .map(decodeURIComponent)
      const ref = { connector, type, id }
      if (links) return json({ links: await memory.links(TENANT, ref) })
      const record = await memory.getRecord(TENANT, ref)
      return record
        ? json({ record })
        : json({ type: 'about:blank', title: 'Not found', status: 404, code: 'NOT_FOUND' }, 404)
    }) as typeof fetch
    const store = warpDrive(
      createClient({ baseUrl: 'https://app.example.com/biscuit', fetch: fake }),
    )
    const people = await store.request(
      queryRecords<BiscuitPerson>({ type: 'person', shared: true, connectors: ['linear'] }),
    )
    expect(people.content.data.map(person => person.name).sort()).toEqual([
      'Ada Lovelace',
      'Grace Hopper',
      'Release Bot',
    ])
    const issue = await store.request(
      findRecord<BiscuitWorkItem>({ connector: 'linear', type: 'issue', id: 'ENG-42' }),
    )
    expect(issue.content.data.key).toBe('ENG-42')
    expect(
      (await store.request(linksOf({ connector: 'linear', type: 'issue', id: 'ENG-42' }))).content
        .data.length,
    ).toBe(0)
    await expect(
      store.request(findRecord({ connector: 'linear', type: 'issue', id: 'nope' })),
    ).rejects.toBeDefined()
    expect(seen).toEqual([
      'POST /biscuit/query',
      'GET /biscuit/records/linear/issue/ENG-42',
      'GET /biscuit/records/linear/issue/ENG-42/links',
      'GET /biscuit/records/linear/issue/nope',
    ])
  })
})

describe('the sink of live updates', () => {
  test('applyUpsert changes the open record and tells its fields', async () => {
    const { client } = await mirror()
    const store = warpDrive(client, { sharedTypeOf: typeIndex(linear) })
    const { content } = await store.request(
      queryRecords<BiscuitWorkItem>(
        { type: 'work-item', shared: true, ids: ['ENG-46'] },
        { include: true },
      ),
    )
    const item = content.data[0]!
    expect(item.state).toBe('in-progress')
    expect(item.assigneeRecords.map(person => person.name)).toEqual(['Ada Lovelace'])
    const before = item.updatedAt

    const changed = stored({
      ...issues[0]!,
      title: 'Fix login now',
      updatedAt: '2026-11-30T08:00:00.000Z',
      shared: {
        ...(issues[0]!.shared as object),
        type: 'work-item',
        kind: 'issue',
        title: 'Fix login now',
        state: 'done',
        stateLabel: 'Done',
        closedAt: '2026-11-30T08:00:00.000Z',
        assignees: [],
      },
    })
    const notified = signals.notified
    expect(applyUpsert(store, changed, { sharedTypeOf: typeIndex(linear) })).toEqual([
      { type: 'biscuit-work-item', id: 'linear:issue:ENG-46' },
    ])
    expect(signals.notified).toBeGreaterThan(notified)
    // The same object has the new values.
    expect(content.data[0] === item).toBe(true)
    expect(item.title).toBe('Fix login now')
    expect(item.state).toBe('done')
    expect(item.closedAt?.toISOString()).toBe('2026-11-30T08:00:00.000Z')
    expect(item.updatedAt).not.toBe(before)
    expect(item.updatedAt?.toISOString()).toBe('2026-11-30T08:00:00.000Z')
    expect(item.assigneeRecords.length).toBe(0)
  })

  test('applyUpsert adds a record that no request loaded, and a late person fills a relationship', async () => {
    const { client } = await mirror([])
    const store = warpDrive(client)
    applyUpsert(store, stored(comments[1]!))
    const key = store.cacheKeyManager.peekResourceKey({
      type: 'biscuit-message',
      id: 'linear:comment:comment-4',
    })!
    const message = store.peekRecord<BiscuitMessage>(key as never)!
    expect(message.body).toContain('Looks good')
    expect(message.author).toEqual({ connector: 'linear', type: 'user', id: 'user-grace' })
    applyUpsert(store, stored(users[1]!))
    expect(message.authorRecord?.name).toBe('Grace Hopper')
  })

  test('applyResources takes what liveMirror of Dovetail publishes', async () => {
    const { client } = await mirror()
    const store = warpDrive(client)
    const { content } = await store.request(
      queryRecords<BiscuitMessage>(
        { type: 'message', shared: true, ids: ['comment-5'] },
        { include: true },
      ),
    )
    const message = content.data[0]!
    expect(message.authorRecord?.name).toBe('Ada Lovelace')
    applyUpsert(store, stored(users[1]!))
    const live = defaultResources(
      stored({
        ...comments[0]!,
        shared: {
          type: 'message',
          body: 'Edited.',
          author: { connector: 'linear', type: 'user', id: 'user-grace' },
          sentAt: '2026-11-15T09:00:00.000Z',
        },
      }),
    )
    // The native resource has no schema in this store: it is dropped. The shared one is kept.
    expect(applyResources(store, live)).toEqual([
      { type: 'biscuit-message', id: 'linear:comment:comment-5' },
    ])
    expect(message.body).toBe('Edited.')
    expect(message.author?.id).toBe('user-grace')
    expect(message.authorRecord?.name).toBe('Grace Hopper')
    expect(message.threadRecord === null).toBe(true)

    // The message loses its author: the attribute and the relationship are empty.
    const bare = stored({ ...comments[0]!, shared: { type: 'message', body: 'No author.' } })
    applyResources(store, defaultResources(bare))
    expect(message.body).toBe('No author.')
    expect(message.author).toBeNull()
    expect(message.sentAt).toBeUndefined()
    expect(message.authorRecord === null).toBe(true)

    // A plain push of a resource of Dovetail, as a sink that does not know this package does
    // it. WarpDrive merges: the feed sends `null` for an absent field, so the attribute is
    // cleared. The feed has no relationships, so the relationship keeps its last value.
    applyResources(store, live)
    store.push({ data: defaultResources(bare)[1]! } as never)
    expect(message.body).toBe('No author.')
    expect(message.author).toBeNull()
    expect(message.authorRecord?.name).toBe('Grace Hopper')
  })

  test('applyRemove takes the record out of the cache and out of the open list', async () => {
    const { client } = await mirror()
    const store = warpDrive(client)
    const { content } = await store.request(
      queryRecords<BiscuitWorkItem>({ type: 'work-item', shared: true, where: { kind: 'issue' } }),
    )
    expect(content.data.length).toBe(5)
    const ref = { connector: 'linear', type: 'issue', id: 'ENG-44' }
    const identifier = { type: 'biscuit-work-item', id: 'linear:issue:ENG-44' }
    expect(applyRemove(store, ref)).toEqual([identifier])
    expect(
      store.cacheKeyManager.peekResourceKey(identifier) && store.peekRecord(identifier) !== null,
    ).toBeFalsy()
    expect(content.data.map(item => item.key)).not.toContain('ENG-44')
    expect(content.data.length).toBe(4)
    // A second remove, and a remove of an unknown record, change nothing.
    expect(applyRemove(store, ref)).toEqual([])
    expect(applyRemove(store, { connector: 'x', type: 'y', id: 'z' })).toEqual([])
    // A record with `deleted: true` goes out too.
    expect(applyUpsert(store, stored({ ...issues[0]!, deleted: true }))).toEqual([
      { type: 'biscuit-work-item', id: 'linear:issue:ENG-46' },
    ])
    expect(content.data.length).toBe(3)
  })
})

describe('codecs', () => {
  test('another Millwork date codec gives its own values', async () => {
    const { client } = await mirror()
    const store = warpDrive(client, { datetime: dateFnsDatetime })
    const { content } = await store.request(
      queryRecords<BiscuitWorkItem>({ type: 'work-item', shared: true, ids: ['ENG-45'] }),
    )
    const closedAt = content.data[0]!.closedAt!
    expect(closedAt).toBeInstanceOf(Date)
    expect(closedAt).not.toBeInstanceOf(BiscuitDate)
    expect(closedAt.constructor.name).toBe('FrozenDate')
    expect(closedAt.toISOString()).toBe('2026-11-24T08:00:00.000Z')
  })

  test('a bad date and an unknown state are undefined, with a report', async () => {
    const { client } = await mirror([])
    const store = warpDrive(client)
    const reports: string[] = []
    onInvalid(report => reports.push(`${report.codec}: ${String(report.raw)}`))
    applyUpsert(
      store,
      stored({
        ...issues[0]!,
        updatedAt: 'yesterday',
        shared: { type: 'work-item', kind: 'issue', title: 'T', state: 'blocked' as 'open' },
      }),
    )
    const item = store.peekRecord<BiscuitWorkItem>({
      type: 'biscuit-work-item',
      id: 'linear:issue:ENG-46',
    })!
    expect(item.state).toBeUndefined()
    expect(item.updatedAt).toBeUndefined()
    expect(item.title).toBe('T')
    expect(reports.sort()).toEqual([
      'biscuit:datetime: yesterday',
      'biscuit:work-item-state: blocked',
    ])
  })
})

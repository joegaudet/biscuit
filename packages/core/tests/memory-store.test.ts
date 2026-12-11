import { describe, expect, it } from 'vitest'
import {
  MAX_QUERY_LIMIT,
  inputIssues,
  memoryStore,
  validateInput,
  type ActionMeta,
  type Approval,
  type Query,
  type Visibility,
} from '../src/index.js'
import { issueRecord, personRecord } from './fake.js'
import { connect, errorOf } from './setup.js'

const ref = (id: string) => ({ connector: 'acme', type: 'issue', id })

async function seeded() {
  let time = Date.parse('2026-12-11T00:00:00.000Z')
  const store = memoryStore({ now: () => new Date((time += 1000)) })
  const one = await connect(store)
  const two = await connect(store, { kind: 'user', userId: 'alice', account: 'octo' })
  const chat = await connect(store, { connector: 'chat', account: 'workspace-1' })
  const other = await connect(store, { tenant: 't2' })
  await store.applyChanges(one, [
    {
      op: 'upsert',
      record: issueRecord('1', {
        title: 'Login bug',
        text: 'The login page shows a bug. Bug again.',
        updatedAt: '2026-12-01T00:00:00.000Z',
        data: { id: '1', state: 'open', labels: ['bug', 'p1'], author: { login: 'ann' } },
      }),
    },
    {
      op: 'upsert',
      record: issueRecord('2', {
        title: 'Docs',
        text: 'Write the login docs.',
        updatedAt: '2026-12-03T00:00:00.000Z',
        scope: 'repo-b',
        data: { id: '2', state: 'closed', labels: [], author: { login: 'bob' } },
        shared: { type: 'work-item', title: 'Docs', state: 'done', kind: 'issue' },
      }),
    },
  ])
  await store.applyChanges(two, [
    {
      op: 'upsert',
      record: issueRecord('3', { updatedAt: '2026-12-02T00:00:00.000Z', scope: undefined }),
    },
  ])
  await store.applyChanges(chat, [
    { op: 'upsert', record: personRecord('chat', 'u1', { email: 'ann@example.com' }) },
  ])
  await store.applyChanges(other, [{ op: 'upsert', record: issueRecord('9') }])
  const ids = async (query: Query, visibility: Visibility = {}, tenant = 't1') =>
    (await store.query(tenant, query, visibility)).records.map(record => record.id)
  return { store, one, two, chat, other, ids }
}

describe('memoryStore: connections', () => {
  it('creates, reads, lists, updates and removes, by tenant', async () => {
    const { store, one, two } = await seeded()
    expect(one.createdAt).toBe(one.updatedAt)
    expect(await store.getConnection('t1', one.id)).toEqual(one)
    expect(await store.getConnection('t2', one.id)).toBeUndefined()
    expect((await store.listConnections('t1')).length).toBe(3)
    expect(await store.listConnections('t1', { connector: 'acme', userId: 'alice' })).toEqual([two])
    expect((await store.findConnections('acme', 'team-1')).map(c => c.tenant).sort()).toEqual([
      't1',
      't2',
    ])

    const updated = await store.updateConnection('t1', one.id, {
      status: 'degraded',
      scopes: ['a'],
    })
    expect(updated).toMatchObject({ status: 'degraded', scopes: ['a'], account: 'team-1' })
    expect(updated.updatedAt > one.updatedAt).toBe(true)
    expect((await errorOf(store.updateConnection('t2', one.id, { status: 'removed' }))).code).toBe(
      'NOT_FOUND',
    )
    expect((await errorOf(connect(store, { id: one.id }))).code).toBe('INVALID_INPUT')
    expect((await errorOf(connect(store, { tenant: '' }))).code).toBe('INVALID_INPUT')

    await store.removeConnection('t2', one.id)
    expect(await store.getConnection('t1', one.id)).toBeDefined()
    await store.removeConnection('t1', one.id)
    expect(await store.getConnection('t1', one.id)).toBeUndefined()
    expect(await store.getCredentials(one.id)).toBeUndefined()
    expect(await store.getRecord('t1', ref('1'))).toBeUndefined()
    expect(await store.getRecord('t1', ref('3'))).toBeDefined()
  })

  it('keeps credentials apart from the connection, and copies them', async () => {
    const { store, one } = await seeded()
    const credentials = await store.getCredentials(one.id)
    expect(credentials).toEqual({ accessToken: 'token-secret-abc123' })
    expect(JSON.stringify(await store.getConnection('t1', one.id))).not.toContain('token-secret')
    await store.setCredentials(one.id, { accessToken: 'new-token-000000' })
    expect((await store.getCredentials(one.id))?.accessToken).toBe('new-token-000000')
    expect((await errorOf(store.setCredentials('missing', {}))).code).toBe('NOT_FOUND')
  })
})

describe('memoryStore: records and query', () => {
  it('upserts, deletes and returns the changed refs', async () => {
    const { store, one } = await seeded()
    const changed = await store.applyChanges(one, [
      { op: 'upsert', record: issueRecord('4') },
      { op: 'delete', ref: ref('1') },
      { op: 'delete', ref: ref('nope') },
      { op: 'refetch', ref: ref('2') },
      { op: 'upsert', record: issueRecord('2', { deleted: true }) },
    ])
    expect(changed).toEqual([ref('4'), ref('1'), ref('2')])
    expect(await store.getRecord('t1', ref('4'))).toMatchObject({
      tenant: 't1',
      connectionId: one.id,
    })
    expect(await store.getRecord('t1', ref('1'))).toBeUndefined()
    expect(await store.getRecord('t2', ref('4'))).toBeUndefined()
  })

  it('returns only the rows of the tenant', async () => {
    const { ids } = await seeded()
    expect(await ids({}, {}, 't2')).toEqual(['9'])
    expect((await ids({})).sort()).toEqual(['1', '2', '3', 'u1'])
  })

  it('filters by connector, type, shared type, ids and updatedSince', async () => {
    const { ids } = await seeded()
    expect(await ids({ connectors: ['chat'] })).toEqual(['u1'])
    expect(await ids({ type: 'issue' })).toEqual(['2', '3', '1'])
    expect(await ids({ type: 'work-item' })).toEqual([])
    expect(await ids({ type: 'work-item', shared: true })).toEqual(['2', '3', '1'])
    expect(await ids({ type: 'person', shared: true })).toEqual(['u1'])
    expect((await ids({ shared: true })).length).toBe(4)
    expect(await ids({ type: 'issue', ids: ['1', '3', '9'] })).toEqual(['3', '1'])
    expect(await ids({ type: 'issue', updatedSince: '2026-12-02T00:00:00.000Z' })).toEqual([
      '2',
      '3',
    ])
  })

  it('filters with where on dot paths of data, or of the shared record', async () => {
    const { ids } = await seeded()
    expect(await ids({ where: { state: 'open' } })).toEqual(['3', '1'])
    expect(await ids({ where: { 'author.login': 'bob' } })).toEqual(['2'])
    // Strict equality: a scalar does not match a list that holds it.
    expect(await ids({ where: { labels: 'p1' } })).toEqual([])
    expect(await ids({ where: { labels: ['bug', 'p1'] } })).toEqual(['1'])
    expect(await ids({ where: { labels: ['p1', 'bug'] } })).toEqual([])
    expect(await ids({ where: { author: { login: 'bob' } } })).toEqual(['2'])
    expect((await errorOf(ids({ where: { 'author..login': 'bob' } }))).code).toBe('INVALID_INPUT')
    expect(await ids({ where: { 'labels.0': 'bug' } })).toEqual(['3', '1'])
    expect(await ids({ where: { state: 'open', 'author.login': 'ann' } })).toEqual(['1'])
    expect(await ids({ where: { state: 'done' } })).toEqual([])
    expect(await ids({ shared: true, where: { state: 'done' } })).toEqual(['2'])
    expect(
      await ids({ shared: true, type: 'person', where: { email: 'ann@example.com' } }),
    ).toEqual(['u1'])
    expect(await ids({ where: { '__proto__.x': 'y' } })).toEqual([])
  })

  it('searches the title and the text, ranked', async () => {
    const { store, ids } = await seeded()
    expect(await ids({ search: 'LOGIN' })).toEqual(['1', '2'])
    expect(await ids({ search: 'login docs' })).toEqual(['2'])
    expect(await ids({ search: 'zebra' })).toEqual([])
    expect(await ids({ search: 'login', order: 'updated-desc' })).toEqual(['2', '1'])
    const page = await store.query('t1', { search: 'bug' }, {})
    expect(page.records[0]!.score).toBeGreaterThan(0)
  })

  it('orders and pages with a cursor', async () => {
    const { store, ids } = await seeded()
    expect(await ids({ type: 'issue', order: 'updated-asc' })).toEqual(['1', '3', '2'])
    const first = await store.query('t1', { type: 'issue', limit: 2 }, {})
    expect(first.records.map(r => r.id)).toEqual(['2', '3'])
    expect(first.cursor).toBeTypeOf('string')
    const second = await store.query('t1', { type: 'issue', limit: 2, cursor: first.cursor }, {})
    expect(second.records.map(r => r.id)).toEqual(['1'])
    expect(second.cursor).toBeUndefined()
    expect((await errorOf(store.query('t1', { cursor: '!!' }, {}))).code).toBe('INVALID_INPUT')
  })

  it('applies the visibility: connections and scopes', async () => {
    const { ids, one, two } = await seeded()
    expect(await ids({ type: 'issue' }, { connections: [two.id] })).toEqual(['3'])
    expect(await ids({}, { connections: [] })).toEqual([])
    expect(
      await ids({ type: 'issue' }, { connections: [one.id], scopes: { acme: ['repo-b'] } }),
    ).toEqual(['2'])
    expect(await ids({}, { scopes: { acme: ['repo-a', 'repo-b'] } })).toEqual(['2', '1'])
    expect((await ids({}, { scopes: { acme: 'all' } })).sort()).toEqual(['1', '2', '3'])
    expect(await ids({}, { scopes: { chat: 'all' } })).toEqual(['u1'])
    expect(await ids({}, { scopes: {} })).toEqual([])
  })

  it('stores links one time, reads them from both ends, clears by source and filters by linkedTo', async () => {
    const { store, ids } = await seeded()
    const link = { from: ref('1'), to: ref('2'), relation: 'mentions', source: 'key' }
    await store.putLinks('t1', [
      link,
      link,
      { ...link, source: 'url' },
      { from: ref('3'), to: ref('1'), relation: 'blocks', source: 'connector' },
    ])
    expect(await store.links('t1', ref('1'))).toHaveLength(3)
    expect(await store.links('t1', ref('2'))).toHaveLength(2)
    expect(await store.links('t2', ref('1'))).toEqual([])
    expect((await ids({ linkedTo: ref('1') })).sort()).toEqual(['2', '3'])
    expect(await ids({ linkedTo: ref('1') }, {}, 't2')).toEqual([])
    await store.clearLinks('t1', ref('1'), 'key')
    expect((await store.links('t1', ref('1'))).map(l => l.source).sort()).toEqual([
      'connector',
      'url',
    ])
    await store.clearLinks('t1', ref('1'))
    expect((await store.links('t1', ref('1'))).map(l => l.source)).toEqual(['connector'])
    expect((await errorOf(store.putLinks('', [link]))).code).toBe('INVALID_INPUT')
  })
})

describe('memoryStore: sync state, deliveries, approvals', () => {
  it('keeps sync states', async () => {
    const store = memoryStore()
    const state = { connectionId: 'c1', resource: 'issues', phase: 'backfill' as const, records: 3 }
    await store.setSyncState(state)
    await store.setSyncState({ ...state, resource: 'users' })
    expect(await store.getSyncState('c1', 'issues')).toEqual(state)
    expect(await store.getSyncState('c2', 'issues')).toBeUndefined()
    expect(await store.listSyncStates('c1')).toHaveLength(2)
  })

  it('claims a delivery one time, for each connector', async () => {
    const store = memoryStore()
    expect(await store.claimDelivery('acme', 'd1')).toBe(true)
    expect(await store.claimDelivery('acme', 'd1')).toBe(false)
    expect(await store.claimDelivery('chat', 'd1')).toBe(true)
    await store.releaseDelivery?.('acme', 'd1')
    expect(await store.claimDelivery('acme', 'd1')).toBe(true)
  })

  it('keeps approvals by tenant', async () => {
    const store = memoryStore()
    const approval: Approval = {
      id: 'a1',
      tenant: 't1',
      action: 'acme.messages.post',
      input: { text: 'hi' },
      connectionId: 'c1',
      caller: { tenant: 't1' },
      risk: 'public',
      state: 'pending',
      createdAt: '2026-12-11T00:00:00.000Z',
    }
    expect(await store.createApproval(approval)).toEqual(approval)
    expect((await errorOf(store.createApproval(approval))).code).toBe('INVALID_INPUT')
    expect(await store.getApproval('t2', 'a1')).toBeUndefined()
    expect(await store.listApprovals('t2')).toEqual([])
    expect(await store.listApprovals('t1', { state: 'pending' })).toEqual([approval])
    expect((await errorOf(store.updateApproval('t2', 'a1', { state: 'approved' }))).code).toBe(
      'NOT_FOUND',
    )
    const updated = await store.updateApproval('t1', 'a1', {
      state: 'approved',
      tenant: 't2',
      id: 'zz',
    })
    expect(updated).toMatchObject({ id: 'a1', tenant: 't1', state: 'approved' })
    expect(await store.listApprovals('t1', { state: 'pending' })).toEqual([])
  })
})

describe('memoryStore: the contract it shares with the Postgres store', () => {
  const link = (from: string, to: string) => ({
    from: ref(from),
    to: ref(to),
    relation: 'mentions',
    source: 'key',
  })

  it('throws on an empty tenant, in each method that takes one', async () => {
    const { store, one } = await seeded()
    const approval: Approval = {
      id: 'a0',
      tenant: '',
      action: 'acme.messages.post',
      input: {},
      connectionId: one.id,
      caller: { tenant: '' },
      risk: 'public',
      state: 'pending',
      createdAt: '2026-12-11T00:00:00.000Z',
    }
    const calls: (() => Promise<unknown>)[] = [
      () => connect(store, { tenant: '' }),
      () => store.getConnection('', one.id),
      () => store.listConnections(''),
      () => store.updateConnection('', one.id, { status: 'live' }),
      () => store.removeConnection('', one.id),
      () => store.applyChanges({ ...one, tenant: '' }, []),
      () => store.getRecord('', ref('1')),
      () => store.query('', {}, {}),
      () => store.putLinks('', [link('1', '2')]),
      () => store.clearLinks('', ref('1')),
      () => store.links('', ref('1')),
      () => store.createApproval(approval),
      () => store.getApproval('', 'a0'),
      () => store.listApprovals(''),
      () => store.updateApproval('', 'a0', { state: 'approved' }),
    ]
    for (const call of calls) expect((await errorOf(call())).code).toBe('INVALID_INPUT')
    expect(await store.getConnection('t1', one.id)).toBeDefined()
  })

  it('does not return an upsert that changes nothing', async () => {
    const { store, one } = await seeded()
    const record = issueRecord('7', {
      updatedAt: '2026-12-05T00:00:00.000Z',
      data: { id: '7', state: 'open', author: { login: 'ann' } },
    })
    expect(await store.applyChanges(one, [{ op: 'upsert', record }])).toEqual([ref('7')])
    const before = await store.getRecord('t1', ref('7'))
    // The keys of `data` in another order, and the same time in another form.
    const same = {
      ...record,
      updatedAt: '2026-12-05T00:00:00Z',
      data: { author: { login: 'ann' }, state: 'open', id: '7' },
    }
    expect(await store.applyChanges(one, [{ op: 'upsert', record: same }])).toEqual([])
    expect(await store.getRecord('t1', ref('7'))).toEqual(before)
    const changed = { ...record, data: { ...same.data, state: 'closed' } }
    expect(await store.applyChanges(one, [{ op: 'upsert', record: changed }])).toEqual([ref('7')])
  })

  it('keeps one copy of a record for each connection, and reads the newest', async () => {
    const { store, one, two, ids } = await seeded()
    await store.applyChanges(one, [
      { op: 'upsert', record: issueRecord('5', { title: 'From one' }) },
    ])
    await store.applyChanges(two, [
      { op: 'upsert', record: issueRecord('5', { title: 'From two' }) },
    ])
    expect(await store.getRecord('t1', ref('5'))).toMatchObject({
      title: 'From two',
      connectionId: two.id,
    })
    expect(await ids({ ids: ['5'] })).toEqual(['5', '5'])
    expect(await ids({ ids: ['5'] }, { connections: [one.id] })).toEqual(['5'])
    await store.applyChanges(one, [{ op: 'upsert', record: issueRecord('5', { title: 'Newer' }) }])
    expect((await store.getRecord('t1', ref('5')))?.connectionId).toBe(one.id)

    // The links stay while one connection still holds the record.
    await store.putLinks('t1', [link('5', '2'), link('2', '5')])
    expect(await store.applyChanges(one, [{ op: 'delete', ref: ref('5') }])).toEqual([ref('5')])
    expect(await store.getRecord('t1', ref('5'))).toMatchObject({ title: 'From two' })
    expect(await store.links('t1', ref('5'))).toHaveLength(2)
    await store.removeConnection('t1', two.id)
    expect(await store.getRecord('t1', ref('5'))).toBeUndefined()
    expect(await store.links('t1', ref('5'))).toEqual([])
    expect(await store.links('t1', ref('2'))).toEqual([])
  })

  it('removes the links of a deleted record, in each direction', async () => {
    const { store, one } = await seeded()
    await store.putLinks('t1', [link('1', '2'), link('2', '1'), link('2', '3')])
    await store.applyChanges(one, [{ op: 'delete', ref: ref('1') }])
    expect(await store.links('t1', ref('1'))).toEqual([])
    expect(await store.links('t1', ref('2'))).toEqual([link('2', '3')])
  })

  it('refuses a connection object that is not a connection of its tenant', async () => {
    const { store, one } = await seeded()
    const change = { op: 'upsert', record: issueRecord('8') } as const
    expect((await errorOf(store.applyChanges({ ...one, tenant: 't2' }, [change]))).code).toBe(
      'NOT_FOUND',
    )
    expect((await errorOf(store.applyChanges({ ...one, id: 'missing' }, [change]))).code).toBe(
      'NOT_FOUND',
    )
    expect(await store.getRecord('t1', ref('8'))).toBeUndefined()
    expect(await store.getRecord('t2', ref('8'))).toBeUndefined()
  })

  it('caps the limit at 500 and pages with a stable cursor', async () => {
    const { store, one } = await seeded()
    expect(MAX_QUERY_LIMIT).toBe(500)
    const many = Array.from({ length: 520 }, (_, index) => ({
      op: 'upsert' as const,
      record: issueRecord(`n${index}`, { updatedAt: '2026-12-04T00:00:00.000Z' }),
    }))
    await store.applyChanges(one, many)
    const capped = await store.query('t1', { type: 'issue', limit: 100_000 }, {})
    expect(capped.records).toHaveLength(500)
    const first = await store.query('t1', { type: 'issue', limit: 5 }, {})
    // A record of the first page goes away. The second page starts where the first ended.
    await store.applyChanges(one, [{ op: 'delete', ref: ref(first.records[0]!.id) }])
    const second = await store.query('t1', { type: 'issue', limit: 5, cursor: first.cursor! }, {})
    expect(second.records.map(record => record.id)).toEqual(
      capped.records.slice(5, 10).map(record => record.id),
    )
    expect((await errorOf(store.query('t1', { cursor: 'x' }, {}))).code).toBe('INVALID_INPUT')
    expect(
      (await errorOf(store.query('t1', { order: 'updated-asc', cursor: first.cursor! }, {}))).code,
    ).toBe('INVALID_INPUT')
  })

  it('changes the state of an approval only along the transition table', async () => {
    let time = Date.parse('2026-12-11T00:00:00.000Z')
    const store = memoryStore({ now: () => new Date((time += 1000)) })
    let count = 0
    const make = () =>
      store.createApproval({
        id: `a${++count}`,
        tenant: 't1',
        action: 'acme.messages.post',
        input: { text: 'hi' },
        connectionId: 'c1',
        caller: { tenant: 't1' },
        risk: 'public',
        state: 'pending',
        createdAt: '2026-12-11T00:00:00.000Z',
      })
    const to = async (id: string, state: Approval['state']) =>
      (await errorOf(store.updateApproval('t1', id, { state }))).code

    const approved = await make()
    const first = await store.updateApproval('t1', approved.id, {
      state: 'approved',
      decidedBy: 'u1',
    })
    expect(first.decidedAt).toEqual(expect.any(String))
    for (const state of ['approved', 'rejected', 'expired', 'pending'] as const) {
      expect(await to(approved.id, state)).toBe('REFUSED')
    }
    // A patch with no state always applies.
    expect(await store.updateApproval('t1', approved.id, { result: { ok: true } })).toMatchObject({
      state: 'approved',
      decidedBy: 'u1',
      result: { ok: true },
    })
    const failed = await store.updateApproval('t1', approved.id, { state: 'failed', error: 'no' })
    expect(failed).toMatchObject({ state: 'failed', decidedBy: 'u1', decidedAt: first.decidedAt })
    expect(await to(approved.id, 'approved')).toBe('REFUSED')

    const expired = await make()
    const once = await store.updateApproval('t1', expired.id, { state: 'expired' })
    // A second expire changes nothing.
    expect(await store.updateApproval('t1', expired.id, { state: 'expired' })).toEqual(once)
    expect(await to(expired.id, 'approved')).toBe('REFUSED')

    const rejected = await make()
    await store.updateApproval('t1', rejected.id, { state: 'rejected' })
    expect(await to(rejected.id, 'failed')).toBe('REFUSED')
    expect((await store.updateApproval('t1', (await make()).id, { state: 'failed' })).state).toBe(
      'failed',
    )
    expect(await to((await make()).id, 'unknown' as never)).toBe('INVALID_INPUT')

    // Of many approves at one time, one wins.
    const raced = await make()
    const results = await Promise.allSettled(
      ['u1', 'u2', 'u3'].map(decidedBy =>
        store.updateApproval('t1', raced.id, { state: 'approved', decidedBy }),
      ),
    )
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  })

  it('takes any connector string for a delivery claim, but not an empty one', async () => {
    const store = memoryStore()
    expect(await store.claimDelivery('biscuit.approval', 't1:a1')).toBe(true)
    expect(await store.claimDelivery('biscuit.oauth-state', 'nonce')).toBe(true)
    expect(await store.claimDelivery('biscuit.approval', 't1:a1')).toBe(false)
    expect((await errorOf(store.claimDelivery('', 'd1'))).code).toBe('INVALID_INPUT')
    expect((await errorOf(store.claimDelivery('acme', ''))).code).toBe('INVALID_INPUT')
  })
})

describe('input validation', () => {
  const action = (input: ActionMeta['input']): ActionMeta => ({
    name: 'acme.x.y',
    connector: 'acme',
    title: 'X',
    description: 'X',
    risk: 'read',
    input,
  })

  it('returns no issue for a valid input, and the paths for an invalid one', () => {
    const meta = action({
      type: 'object',
      required: ['a'],
      properties: {
        a: { type: 'string' },
        b: { type: 'object', properties: { c: { type: 'integer' } } },
      },
    })
    expect(inputIssues(meta, { a: 'x', b: { c: 1 } })).toEqual([])
    expect(() => validateInput(meta, { a: 'x' })).not.toThrow()
    expect(inputIssues(meta, { a: 1, b: { c: 'x' } }).map(issue => issue.path)).toEqual([
      '/a',
      '/b/c',
    ])
    expect(inputIssues(meta, 'text')[0]!.path).toBe('')
  })

  it('does not compile a schema until the first use', () => {
    // A schema that cannot compile is no error until an input arrives.
    const meta = action({ type: 'object', properties: { a: { $ref: '#/$defs/missing' } } })
    expect(() => validateInput(meta, { a: 1 })).toThrowError(/input schema/)
    expect(() => validateInput(action({ type: 'object' }), {})).not.toThrow()
  })
})

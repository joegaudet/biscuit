import { describe, expect, it } from 'vitest'
import {
  actionsFrom,
  createHttpClient,
  graphqlAction,
  paginate,
  restAction,
  restRequest,
  type Action,
  type ActionContext,
  type Connection,
  type GraphqlOperation,
  type RestOperation,
} from '../src/index.js'
import { acme, BASE, fakeFetch, json, manifest, type FakeHandler } from './fake.js'
import { errorOf } from './setup.js'

const connection: Connection = {
  id: 'c1',
  tenant: 't1',
  connector: 'acme',
  kind: 'install',
  account: 'team-1',
  status: 'live',
  scopes: [],
  meta: {},
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function context(handler: FakeHandler) {
  const { fetch, calls } = fakeFetch(handler)
  const http = createHttpClient({
    connector: acme(),
    connection,
    credentials: async () => ({ accessToken: 'token-secret-abc123' }),
    fetch,
    sleep: async () => undefined,
  })
  const ctx: ActionContext = { connection, http, tenant: 't1', settings: {} }
  return { ctx, calls }
}

const op = (name: string) => manifest.find(entry => entry.name === name)!
const rest = (name: string) => restAction(op(name) as RestOperation)
const graphql = (name: string) => graphqlAction(op(name) as GraphqlOperation)

describe('restAction', () => {
  it('keeps the meta of the operation', () => {
    const action = rest('acme.issues.create')
    expect(action.name).toBe('acme.issues.create')
    expect(action.risk).toBe('write')
    expect(action.method).toBe('POST')
  })

  it('puts each input key in the path, the query, a header or the JSON body', async () => {
    const { ctx, calls } = context(() => json({ id: '9' }, { status: 201 }))
    const output = await rest('acme.issues.create').run(ctx, {
      repo: 'team/a b',
      title: 'Bug',
      labels: ['x'],
      notify: true,
      'Idempotency-Key': 'k1',
    })
    expect(output).toEqual({ id: '9' })
    const call = calls[0]!
    expect(call.method).toBe('POST')
    expect(call.url.toString()).toBe(`${BASE}/repos/team%2Fa%20b/issues?notify=true`)
    expect(call.headers.get('idempotency-key')).toBe('k1')
    expect(call.body).toEqual({ title: 'Bug', labels: ['x'] })
  })

  it('sends no body for a GET', async () => {
    const { ctx, calls } = context(() => json([]))
    await rest('acme.issues.list').run(ctx, { repo: 'a', state: 'open' })
    expect(calls[0]!.url.toString()).toBe(`${BASE}/repos/a/issues?state=open`)
    expect(calls[0]!.text).toBeUndefined()
  })

  it.each(['..', '.', ''])('refuses the path value %j', async value => {
    const { ctx, calls } = context(() => json({}))
    const error = await errorOf(rest('acme.issues.get').run(ctx, { id: value }))
    expect(error.code).toBe('INVALID_INPUT')
    expect(calls).toHaveLength(0)
  })

  it('encodes a path value, so it cannot reach another path', async () => {
    const { ctx, calls } = context(() => json({}))
    await rest('acme.issues.get').run(ctx, { id: '../../admin?x=1#y' })
    expect(calls[0]!.url.pathname).toBe('/v1/issues/..%2F..%2Fadmin%3Fx%3D1%23y')
    expect(calls[0]!.url.search).toBe('')
  })

  it('refuses a missing path value and an input that is not an object', async () => {
    const { ctx } = context(() => json({}))
    expect((await errorOf(rest('acme.issues.get').run(ctx, {}))).code).toBe('INVALID_INPUT')
    expect((await errorOf(rest('acme.issues.get').run(ctx, 'x'))).code).toBe('INVALID_INPUT')
  })

  it('sends a form body', async () => {
    const { ctx, calls } = context(() => json({ ok: true }))
    await rest('acme.messages.post').run(ctx, { channel: 'C1', text: 'hi there' })
    expect(calls[0]!.headers.get('content-type')).toBe('application/x-www-form-urlencoded')
    expect(calls[0]!.text).toBe('channel=C1&text=hi+there')
  })

  it('sends a multipart body', async () => {
    const { ctx, calls } = context(() => json({ ok: true }))
    await rest('acme.files.upload').run(ctx, {
      name: 'a.txt',
      tags: ['x', 'y'],
      meta: { a: 1 },
      file: new Blob(['hello']),
    })
    const form = calls[0]!.form!
    expect(form.get('name')).toBe('a.txt')
    expect(form.getAll('tags')).toEqual(['x', 'y'])
    expect(form.get('meta')).toBe('{"a":1}')
    expect(form.get('file')).toBeInstanceOf(Blob)
    expect(calls[0]!.headers.get('content-type')).toBeNull()
  })

  it('sends one input key as the whole body with bodyKey', async () => {
    const { ctx, calls } = context(() => json({}))
    await rest('acme.labels.replace').run(ctx, { id: '7', labels: ['a', 'b'] })
    expect(calls[0]!.method).toBe('PUT')
    expect(calls[0]!.url.pathname).toBe('/v1/issues/7/labels')
    expect(calls[0]!.body).toEqual(['a', 'b'])
  })

  it('builds the request without a call', () => {
    expect(restRequest(op('acme.issues.get') as RestOperation, { id: '5' })).toEqual({
      method: 'GET',
      url: '/issues/5',
      query: {},
      headers: {},
    })
  })
})

describe('graphqlAction', () => {
  it('posts the document and the variables and returns the root field', async () => {
    const { ctx, calls } = context(() =>
      json({ data: { closeIssue: { id: '1', state: 'closed' } } }),
    )
    const output = await graphql('acme.issues.close').run(ctx, { id: '1' })
    expect(output).toEqual({ id: '1', state: 'closed' })
    expect(calls[0]!.method).toBe('POST')
    expect(calls[0]!.url.toString()).toBe(`${BASE}/graphql`)
    expect(calls[0]!.body).toEqual({
      query: 'mutation Close($id: ID!) { closeIssue(id: $id) { id state } }',
      variables: { id: '1' },
    })
  })

  it('takes another endpoint', async () => {
    const { ctx, calls } = context(() => json({ data: { closeIssue: null } }))
    const action = graphqlAction(op('acme.issues.close') as GraphqlOperation, {
      endpoint: '/gql/v2',
    })
    expect(await action.run(ctx, { id: '1' })).toBeNull()
    expect(calls[0]!.url.pathname).toBe('/v1/gql/v2')
  })

  it('throws UPSTREAM when the response has errors', async () => {
    const { ctx } = context(() =>
      json({ data: null, errors: [{ message: 'Not allowed', path: ['closeIssue'] }] }),
    )
    const error = await errorOf(graphql('acme.issues.close').run(ctx, { id: '1' }))
    expect(error.code).toBe('UPSTREAM')
    expect(error.message).toContain('Not allowed')
    expect(error.details).toEqual({ errors: [{ message: 'Not allowed', path: 'closeIssue' }] })
  })
})

describe('actionsFrom', () => {
  it('makes one action for each entry', () => {
    const actions = actionsFrom(manifest)
    expect(actions.map(action => action.name)).toEqual(manifest.map(entry => entry.name))
    expect(actions.every(action => typeof action.run === 'function')).toBe(true)
  })
})

async function collect<T>(pages: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = []
  for await (const page of pages) out.push(page)
  return out
}

describe('paginate', () => {
  it('follows page numbers until a short page', async () => {
    const { ctx, calls } = context(call => {
      const page = Number(call.url.searchParams.get('page'))
      return json(page === 1 ? [1, 2] : page === 2 ? [3, 4] : [5])
    })
    const pages = await collect(paginate(rest('acme.issues.list'), ctx, { repo: 'a', per_page: 2 }))
    expect(pages).toEqual([[1, 2], [3, 4], [5]])
    expect(calls.map(call => call.url.searchParams.get('page'))).toEqual(['1', '2', '3'])
  })

  it('stops at an empty page when it knows no page size', async () => {
    const { ctx, calls } = context(call =>
      json(call.url.searchParams.get('page') === '1' ? { items: [1] } : { items: [] }),
    )
    const pages = await collect(paginate(rest('acme.issues.list'), ctx, { repo: 'a' }))
    expect(pages).toEqual([{ items: [1] }])
    expect(calls).toHaveLength(2)
  })

  it('follows a cursor in the output', async () => {
    const { ctx, calls } = context(call => {
      const after = (call.body as { variables: { after?: string } }).variables.after
      return json({
        data: {
          search:
            after === undefined
              ? { nodes: [{ id: '1' }], pageInfo: { endCursor: 'c1', hasNextPage: true } }
              : { nodes: [{ id: '2' }], pageInfo: { endCursor: 'c2', hasNextPage: false } },
        },
      })
    })
    const pages = await collect(paginate(graphql('acme.search.issues'), ctx, { q: 'bug' }))
    expect(pages.map(page => (page as { nodes: unknown[] }).nodes)).toEqual([
      [{ id: '1' }],
      [{ id: '2' }],
    ])
    expect(calls).toHaveLength(2)
    expect((calls[1]!.body as { variables: unknown }).variables).toEqual({ q: 'bug', after: 'c1' })
  })

  it('stops when a cursor comes back a second time', async () => {
    const { ctx, calls } = context(() =>
      json({ data: { search: { nodes: [], pageInfo: { endCursor: 'same', hasNextPage: true } } } }),
    )
    await collect(paginate(graphql('acme.search.issues'), ctx, { q: 'bug' }))
    expect(calls).toHaveLength(2)
  })

  it('follows the Link header', async () => {
    const { ctx, calls } = context(call =>
      call.url.searchParams.get('page') === '2'
        ? json(['b'], { headers: { link: `<${BASE}/events?per_page=1>; rel="first"` } })
        : json(['a'], {
            headers: {
              link: `<${BASE}/events?per_page=1>; rel="prev", <${BASE}/events?per_page=1&page=2>; rel="next"`,
            },
          }),
    )
    const pages = await collect(paginate(rest('acme.events.list'), ctx, { per_page: 1 }))
    expect(pages).toEqual([['a'], ['b']])
    expect(calls[1]!.url.toString()).toBe(`${BASE}/events?per_page=1&page=2`)
    expect(calls[1]!.headers.get('authorization')).toBe('Bearer token-secret-abc123')
  })

  it('sends no token to a next link of another origin', async () => {
    const { ctx, calls } = context(call =>
      call.url.host === 'evil.test'
        ? json([])
        : json(['a'], { headers: { link: '<https://evil.test/events>; rel="next"' } }),
    )
    await collect(paginate(rest('acme.events.list'), ctx, {}))
    expect(calls[1]!.url.host).toBe('evil.test')
    expect(calls[1]!.headers.get('authorization')).toBeNull()
  })

  it('obeys maxPages and yields one page for an action with no paging', async () => {
    const { ctx, calls } = context(() => json([1, 2]))
    const limited = await collect(
      paginate(rest('acme.issues.list'), ctx, { repo: 'a', per_page: 2 }, { maxPages: 2 }),
    )
    expect(limited).toHaveLength(2)
    const single = await collect(paginate(rest('acme.issues.get') as Action, ctx, { id: '1' }))
    expect(single).toEqual([[1, 2]])
    expect(calls).toHaveLength(3)
  })
})

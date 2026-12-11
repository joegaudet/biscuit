import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  cursorPages,
  fakeService,
  fixture,
  graphqlErrors,
  linkHeaderPages,
  loadFixtures,
  parseGraphqlOperation,
  recordedFixture,
  relayConnection,
  relayPages,
  reply,
} from '../src/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const BASE = 'https://api.widgets.test/v1'
const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

describe('fakeService routes', () => {
  it('matches a method and a path with parameters, below the base URL', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/repos/{owner}/{repo}/issues', request => ({
      owner: request.params.owner,
      repo: request.params.repo,
      state: request.query.get('state'),
    }))
    const response = await service.fetch(`${BASE}/repos/a%2Fb/c/issues?state=open`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ owner: 'a/b', repo: 'c', state: 'open' })
    expect(service.requests[0]).toMatchObject({
      method: 'GET',
      path: '/repos/a%2Fb/c/issues',
      route: 'GET /repos/{owner}/{repo}/issues',
    })
  })

  it('answers with a fixture, a reply, a Response or a plain value', async () => {
    const service = fakeService({ baseUrl: BASE })
    service
      .on('GET', '/a', { plain: true })
      .on('GET', '/b', reply({ made: true }, { status: 201, headers: { etag: 'x' } }))
      .on('GET', '/c', () => new Response('text', { status: 202 }))
      .on('GET', '/d', recordedFixture(join(here, 'fixtures/items/get.json')))
      .on('DELETE', '/e')
    expect(await (await service.fetch(`${BASE}/a`)).json()).toEqual({ plain: true })
    const b = await service.fetch(`${BASE}/b`)
    expect([b.status, b.headers.get('etag')]).toEqual([201, 'x'])
    expect((await service.fetch(`${BASE}/c`)).status).toBe(202)
    expect(await (await service.fetch(`${BASE}/d`)).json()).toMatchObject({ id: '1' })
    expect((await service.fetch(`${BASE}/e`, { method: 'DELETE' })).status).toBe(204)
  })

  it('logs the method, the URL, the headers and the parsed body', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('POST', '/items', request => reply(request.body, { status: 201 }))
    service.on('POST', '/form', {})
    await service.fetch(`${BASE}/items`, {
      ...json({ title: 'New' }),
      headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
    })
    await service.fetch(`${BASE}/form`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ a: '1' }).toString(),
    })
    const [first, second] = service.requests
    expect(first?.body).toEqual({ title: 'New' })
    expect(first?.headers.get('authorization')).toBe('Bearer t')
    expect(first?.url.href).toBe(`${BASE}/items`)
    expect(second?.body).toEqual({ a: '1' })
    expect(service.requestsTo('POST', '/items')).toHaveLength(1)
  })

  it('lets the route that was added last win', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/a', { n: 1 }).on('GET', '/a', { n: 2 })
    expect(await (await service.fetch(`${BASE}/a`)).json()).toEqual({ n: 2 })
  })

  it('routes another origin by its absolute URL', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('POST', 'https://widgets.test/oauth/token', { access_token: 'x' })
    const response = await service.fetch('https://widgets.test/oauth/token', { method: 'POST' })
    expect(response.status).toBe(200)
    expect((await service.fetch('https://other.test/oauth/token', { method: 'POST' })).status).toBe(
      404,
    )
  })
})

describe('a base URL with a path', () => {
  // The cases of the bug: an absolute route of the base origin never matched, and neither did
  // `requestsTo`, when the base URL had a path.
  it('matches an absolute route of the base origin, below the base path', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', `${BASE}/items/{id}`, request => ({ id: request.params.id }))
    const response = await service.fetch(`${BASE}/items/7`)
    expect(await response.json()).toEqual({ id: '7' })
    expect(service.requestsTo('GET', `${BASE}/items/{id}`)).toHaveLength(1)
    expect(service.requestsTo('GET', '/items/{id}')).toHaveLength(1)
    expect(service.requestsTo('GET', `${BASE}/items/7`)[0]?.route).toBe(
      'GET https://api.widgets.test/v1/items/{id}',
    )
    service.verify()
  })

  it('matches an absolute route of the base origin outside the base path', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('POST', 'https://api.widgets.test/oauth/token', { access_token: 'x' })
    service.on('GET', '/items', [])
    const token = await service.fetch('https://api.widgets.test/oauth/token', { method: 'POST' })
    expect(await token.json()).toEqual({ access_token: 'x' })
    expect(service.requestsTo('POST', 'https://api.widgets.test/oauth/token')).toHaveLength(1)
    // A relative route stays below the base path: `/oauth/token` is `/v1/oauth/token`.
    expect(service.requestsTo('POST', '/oauth/token')).toEqual([])
    // And a relative route does not answer a path outside the base path.
    expect((await service.fetch('https://api.widgets.test/items')).status).toBe(404)
    expect(service.requestsTo('GET', '/items')).toEqual([])
    expect(service.unmatched.map(request => request.url.pathname)).toEqual(['/items'])
  })

  it('limits a simulated failure with a relative path to the base path', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/items', [])
    service.on('GET', 'https://api.widgets.test/items', ['outside'])
    service.fail({ status: 500, path: '/items' })
    expect((await service.fetch('https://api.widgets.test/items')).status).toBe(200)
    expect((await service.fetch(`${BASE}/items`)).status).toBe(500)
  })

  it('answers GraphQL at an endpoint beside the base path', async () => {
    // GitHub Enterprise Server: REST at `/api/v3`, GraphQL at `/api/graphql`.
    const service = fakeService({
      baseUrl: 'https://ghe.widgets.test/api/v3',
      graphqlPath: 'https://ghe.widgets.test/api/graphql',
    })
    service.graphql('viewer', { login: 'ada' })
    service.on('GET', '/user', { login: 'ada' })
    const response = await service.fetch(
      'https://ghe.widgets.test/api/graphql',
      json({ query: '{ viewer { login } }' }),
    )
    expect(await response.json()).toEqual({ data: { viewer: { login: 'ada' } } })
    expect((await service.fetch('https://ghe.widgets.test/api/v3/user')).status).toBe(200)
    // The default endpoint below the base path is not GraphQL now.
    const below = await service.fetch(
      'https://ghe.widgets.test/api/v3/graphql',
      json({ query: '{ viewer { login } }' }),
    )
    expect(below.status).toBe(404)
    // An explicit route for the endpoint works too, and `requestsTo` finds both calls.
    service.on('POST', 'https://ghe.widgets.test/api/graphql', { data: { viewer: null } })
    await service.fetch(
      'https://ghe.widgets.test/api/graphql',
      json({ query: '{ viewer { id } }' }),
    )
    expect(service.requestsTo('POST', 'https://ghe.widgets.test/api/graphql')).toHaveLength(2)
  })
})

describe('strict mode', () => {
  it('records a request with no route, and verify() throws', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/known', {})
    await service.fetch(`${BASE}/known`)
    expect(() => service.verify()).not.toThrow()
    const response = await service.fetch(`${BASE}/unknown?x=1`)
    expect(response.status).toBe(404)
    expect(service.unmatched).toHaveLength(1)
    expect(() => service.verify()).toThrow('No route for GET https://api.widgets.test/v1/unknown')
    service.reset()
    expect(() => service.verify()).not.toThrow()
  })

  it('does not record it with strict: false', async () => {
    const service = fakeService({ baseUrl: BASE, strict: false })
    expect((await service.fetch(`${BASE}/unknown`)).status).toBe(404)
    expect(() => service.verify()).not.toThrow()
  })
})

describe('simulated failures', () => {
  it('answers 401, 429 and 5xx in order, then the route', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/a', { ok: true })
    service.unauthorized().rateLimited({ retryAfter: 7 }).serverError({ times: 2 })
    const statuses: number[] = []
    const retryAfter: (string | null)[] = []
    for (let index = 0; index < 5; index += 1) {
      const response = await service.fetch(`${BASE}/a`)
      statuses.push(response.status)
      retryAfter.push(response.headers.get('retry-after'))
    }
    expect(statuses).toEqual([401, 429, 503, 503, 200])
    expect(retryAfter).toEqual([null, '7', '0', '0', null])
    expect(service.requests.map(request => request.simulated)).toEqual([
      401,
      429,
      503,
      503,
      undefined,
    ])
  })

  it('limits a failure to a method and a path', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('*', '/a', {}).on('GET', '/b', {})
    service.fail({ status: 500, method: 'POST', path: '/a', times: 5 })
    expect((await service.fetch(`${BASE}/b`)).status).toBe(200)
    expect((await service.fetch(`${BASE}/a`)).status).toBe(200)
    expect((await service.fetch(`${BASE}/a`, { method: 'POST' })).status).toBe(500)
  })
})

describe('auth helpers', () => {
  it('finds credentials that went to another origin', async () => {
    const service = fakeService({ baseUrl: BASE, strict: false })
    await service.fetch(`${BASE}/a`, { headers: { authorization: 'Bearer secret-token-1' } })
    expect(() => service.assertAuthOnlyToOrigin(['secret-token-1'])).not.toThrow()
    await service.fetch('https://evil.test/a?key=secret-token-1')
    expect(service.authLeaks(['secret-token-1'])).toHaveLength(1)
    expect(() => service.assertAuthOnlyToOrigin(['secret-token-1'])).toThrow(
      'Credentials went to another origin than https://api.widgets.test: GET https://evil.test/a',
    )
    expect(() =>
      service.assertAuthOnlyToOrigin(['secret-token-1'], ['https://evil.test']),
    ).not.toThrow()
  })

  it('flags any Authorization header to another origin when no secret is given', async () => {
    const service = fakeService({ baseUrl: BASE, strict: false })
    await service.fetch('https://evil.test/a', { headers: { authorization: 'Bearer x' } })
    expect(service.authLeaks()).toHaveLength(1)
  })
})

describe('GraphQL', () => {
  it('reads the operation and the root field of a document', () => {
    expect(
      parseGraphqlOperation('query Issues($n: Int = 5) { issues(first: $n) { nodes { id } } }'),
    ).toEqual({
      operationType: 'query',
      operationName: 'Issues',
      field: 'issues',
      responseKey: 'issues',
    })
    expect(parseGraphqlOperation('mutation { mine: issueCreate(input: {}) { success } }')).toEqual({
      operationType: 'mutation',
      operationName: undefined,
      field: 'issueCreate',
      responseKey: 'mine',
    })
    expect(parseGraphqlOperation('# c\n{ viewer { id } }')?.field).toBe('viewer')
    expect(parseGraphqlOperation('query A { a } query B { b }', 'B')).toMatchObject({
      field: 'b',
      operationName: 'B',
    })
  })

  it('matches by root field or by operation name and wraps the data', async () => {
    const service = fakeService({ baseUrl: BASE })
    service
      .graphql('issues', call => ({ nodes: [{ id: String(call.variables.first) }] }))
      .graphql('CloseIt', { success: true })
      .graphql('broken', () => graphqlErrors('Nope'))
    const issues = await service.fetch(
      `${BASE}/graphql`,
      json({
        query: 'query Q($first: Int) { issues(first: $first) { nodes { id } } }',
        variables: { first: 3 },
      }),
    )
    expect(await issues.json()).toEqual({ data: { issues: { nodes: [{ id: '3' }] } } })
    const close = await service.fetch(
      `${BASE}/graphql`,
      json({ query: 'mutation CloseIt { issueClose(id: "1") { success } }' }),
    )
    expect(await close.json()).toEqual({ data: { issueClose: { success: true } } })
    const broken = await service.fetch(`${BASE}/graphql`, json({ query: '{ broken }' }))
    expect(await broken.json()).toEqual({ data: null, errors: [{ message: 'Nope' }] })
    expect(service.requests[0]?.graphql).toMatchObject({ field: 'issues', operationType: 'query' })

    const none = await service.fetch(`${BASE}/graphql`, json({ query: '{ teams { id } }' }))
    expect(none.status).toBe(404)
    expect(() => service.verify()).toThrow('No route for GraphQL teams')
  })

  const SDL = `
    type Query { issue(id: ID!): Issue, issues(first: Int, after: String): IssueConnection! }
    type Issue { id: ID!, title: String!, state: State!, estimate: Int }
    enum State { OPEN CLOSED }
    type IssueConnection { nodes: [Issue!]!, pageInfo: PageInfo! }
    type PageInfo { hasNextPage: Boolean!, endCursor: String }
  `
  const ask = (service: ReturnType<typeof fakeService>, query: string, variables = {}) =>
    service.fetch(`${BASE}/graphql`, json({ query, variables }))

  it('checks the document and the fixture data against SDL', async () => {
    const service = fakeService({ baseUrl: BASE, graphqlSchema: SDL })
    service.graphql('issue', call =>
      call.variables.id === 'bad'
        ? { id: '1', state: 'DONE' }
        : { id: '1', title: 'One', state: 'OPEN', extra: 'dropped' },
    )
    const good = await ask(service, 'query($id: ID!) { issue(id: $id) { id title state } }', {
      id: '1',
    })
    // Only the fields that the document selects come back.
    expect(await good.json()).toEqual({ data: { issue: { id: '1', title: 'One', state: 'OPEN' } } })
    expect(service.violations).toEqual([])

    const drift = await ask(service, 'query($id: ID!) { issue(id: $id) { id title state } }', {
      id: 'bad',
    })
    expect(drift.status).toBe(422)
    expect(service.violations.join('\n')).toMatch(/GraphQL issue: response at issue\.(title|state)/)

    service.reset()
    const wrongField = await ask(service, '{ issue(id: "1") { id nope } }')
    expect(wrongField.status).toBe(422)
    expect(service.violations[0]).toContain('Cannot query field "nope"')
    expect(() => service.verify()).toThrow('Cannot query field')

    service.reset()
    await ask(service, 'query($id: ID!) { issue(id: $id) { id } }', {})
    expect(service.violations[0]).toContain('request: Variable "$id"')
  })

  it('pages a Relay connection', async () => {
    const items = [1, 2, 3].map(number => ({
      id: String(number),
      title: `T${number}`,
      state: 'OPEN',
    }))
    const service = fakeService({ baseUrl: BASE, graphqlSchema: SDL })
    service.graphql('issues', relayPages(items))
    const query =
      'query($first: Int, $after: String) { issues(first: $first, after: $after) { nodes { id } pageInfo { hasNextPage endCursor } } }'
    const one = (await (await ask(service, query, { first: 2 })).json()) as {
      data: { issues: { nodes: unknown[]; pageInfo: { hasNextPage: boolean; endCursor: string } } }
    }
    expect(one.data.issues.nodes).toEqual([{ id: '1' }, { id: '2' }])
    expect(one.data.issues.pageInfo.hasNextPage).toBe(true)
    const two = (await (
      await ask(service, query, { first: 2, after: one.data.issues.pageInfo.endCursor })
    ).json()) as typeof one
    expect(two.data.issues.nodes).toEqual([{ id: '3' }])
    expect(two.data.issues.pageInfo.hasNextPage).toBe(false)
    expect(relayConnection(items, { first: 1 }).edges[0]).toEqual({
      node: items[0],
      cursor: 'cursor-1',
    })
  })
})

describe('pagination helpers', () => {
  const items = [1, 2, 3, 4, 5].map(id => ({ id }))

  it('pages with a Link header', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/items', linkHeaderPages(items))
    const first = await service.fetch(`${BASE}/items?per_page=2&state=open`)
    expect(await first.json()).toEqual([{ id: 1 }, { id: 2 }])
    expect(first.headers.get('link')).toBe(
      `<${BASE}/items?per_page=2&state=open&page=2>; rel="next", <${BASE}/items?per_page=2&state=open&page=3>; rel="last"`,
    )
    const last = await service.fetch(`${BASE}/items?per_page=2&state=open&page=3`)
    expect(await last.json()).toEqual([{ id: 5 }])
    expect(last.headers.get('link')).toContain('rel="prev"')
    expect(last.headers.get('link')).not.toContain('rel="next"')
  })

  it('pages with a cursor, in the query or in the body', async () => {
    const service = fakeService({ baseUrl: BASE })
    service.on('GET', '/items', cursorPages(items))
    service.on(
      'POST',
      '/query',
      cursorPages(items, {
        cursorParam: 'start_cursor',
        limitParam: 'page_size',
        shape: page => ({
          results: page.items,
          next_cursor: page.nextCursor ?? null,
          has_more: page.hasMore,
        }),
      }),
    )
    const seen: unknown[] = []
    let cursor: string | null = ''
    while (cursor !== null) {
      const body = (await (await service.fetch(`${BASE}/items?cursor=${cursor}`)).json()) as {
        items: unknown[]
        next_cursor: string | null
      }
      seen.push(...body.items)
      cursor = body.next_cursor
    }
    expect(seen).toEqual(items)
    const page = await service.fetch(
      `${BASE}/query`,
      json({ page_size: 4, start_cursor: 'cursor-2' }),
    )
    expect(await page.json()).toEqual({
      results: [{ id: 3 }, { id: 4 }, { id: 5 }],
      next_cursor: null,
      has_more: false,
    })
    expect((await service.fetch(`${BASE}/items?cursor=junk`)).status).toBe(400)
  })
})

describe('OpenAPI validation', () => {
  const openapi = {
    openapi: '3.0.3',
    paths: {
      '/items/{id}': {
        get: {
          responses: {
            '200': {
              content: { 'application/json': { schema: { $ref: '#/components/schemas/item' } } },
            },
            '404': { description: 'Gone' },
          },
        },
      },
      '/items': {
        get: {
          parameters: [{ name: 'state', in: 'query', required: true, schema: { type: 'string' } }],
          responses: {
            '200': {
              content: {
                'application/json': {
                  schema: { type: 'array', items: { $ref: '#/components/schemas/item' } },
                },
              },
            },
          },
        },
        post: {
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['title'],
                  properties: { title: { type: 'string' } },
                },
              },
            },
          },
          responses: {
            '201': {
              content: { 'application/json': { schema: { $ref: '#/components/schemas/item' } } },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        item: {
          type: 'object',
          required: ['id', 'title', 'state', 'owner'],
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            state: { type: 'string', enum: ['open', 'closed'] },
            owner: { $ref: '#/components/schemas/nullable-user' },
            parent: { $ref: '#/components/schemas/item' },
          },
        },
        'nullable-user': {
          type: 'object',
          nullable: true,
          required: ['login'],
          properties: { login: { type: 'string' } },
        },
      },
    },
  }
  const fixtures = loadFixtures(join(here, 'fixtures'))

  it('accepts a fixture that matches the document', async () => {
    const service = fakeService({ baseUrl: BASE, openapi })
    service.on('GET', '/items/{id}', fixtures['items/get'])
    expect((await service.fetch(`${BASE}/items/1`)).status).toBe(200)
    expect(service.violations).toEqual([])
  })

  it('refuses a fixture that drifted, a bad request body and an unknown operation', async () => {
    const service = fakeService({ baseUrl: BASE, openapi, openapiIgnore: ['/ignored'] })
    service
      .on('GET', '/items/{id}', { id: 1, title: 'x', state: 'weird', owner: { name: 'no login' } })
      .on('POST', '/items', reply(fixtures['items/get']?.body, { status: 201 }))
      .on('GET', '/items', [])
      .on('GET', '/nowhere', {})
      .on('GET', '/ignored', {})
    const drift = await service.fetch(`${BASE}/items/1`)
    expect(drift.status).toBe(422)
    const text = service.violations.join('\n')
    expect(text).toContain('GET /items/1: response 200 at /id')
    expect(text).toContain('/state')
    expect(text).toContain('/owner')

    service.reset()
    await service.fetch(`${BASE}/items`, json({ name: 'no title' }))
    expect(service.violations[0]).toContain('POST /items: request body')
    expect((await service.fetch(`${BASE}/items`, json({ title: 'ok' }))).status).toBe(201)

    service.reset()
    await service.fetch(`${BASE}/items`)
    expect(service.violations).toEqual([
      'GET /items: request: the required query parameter "state" is missing',
    ])
    service.reset()
    await service.fetch(`${BASE}/nowhere`)
    expect(service.violations).toEqual([
      'GET /nowhere: the operation is not in the OpenAPI document',
    ])
    service.reset()
    expect((await service.fetch(`${BASE}/ignored`)).status).toBe(200)
    expect(() => service.verify()).not.toThrow()
  })

  it('does not check a simulated failure', async () => {
    const service = fakeService({ baseUrl: BASE, openapi })
    service.on('GET', '/items/{id}', fixtures['items/get']).serverError()
    expect((await service.fetch(`${BASE}/items/1`)).status).toBe(503)
    expect(service.violations).toEqual([])
  })
})

describe('fixtures', () => {
  it('loads each file below a directory, with its source', () => {
    const fixtures = loadFixtures(join(here, 'fixtures'))
    expect(Object.keys(fixtures).sort()).toEqual(['items/get', 'rate-limited'])
    expect(fixtures['items/get']?.source.kind).toBe('hand-made')
    expect(fixtures['rate-limited']).toMatchObject({ status: 429, headers: { 'retry-after': '0' } })
  })

  it('refuses a file with no source, and a recorded file with no origin', () => {
    expect(() => recordedFixture(join(here, 'widgets.ts'))).toThrow('cannot read the file')
    expect(() => recordedFixture(join(here, '../package.json'))).toThrow('"source.kind" must be')
    expect(fixture({ a: 1 }).source).toEqual({ kind: 'hand-made' })
    expect(fixture({ a: 1 }, { kind: 'schema-example', from: 'x.json#/a' }).reply().status).toBe(
      200,
    )
  })
})

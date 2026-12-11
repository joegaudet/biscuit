import { isBiscuitError } from '@biscuit-ts/core'
import { graphqlErrors, harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { githubConnector } from '../src/base.js'

const connector = githubConnector({ actions: [] })
// Hand-made: the shape of a GraphQL `search` answer for pull requests.
const found = { nodes: [{ number: 12, title: 'Stack 1/2', headRefName: 'stack-1' }] }
const SEARCH =
  'query Stack($q: String!) { search(query: $q, type: ISSUE, first: 20) { nodes { ... on PullRequest { number title headRefName } } } }'

async function refused(run: Promise<unknown>, pattern: RegExp): Promise<void> {
  const error = await run.catch((caught: unknown) => caught)
  expect(isBiscuitError(error, 'INVALID_INPUT')).toBe(true)
  expect(String(error)).toMatch(pattern)
}

describe('graphql', () => {
  it('has a read action and a write action', () => {
    const meta = (name: string) => connector.actions.find(action => action.name === name)
    expect(meta('github.graphql.query')).toMatchObject({ risk: 'read', generated: false })
    expect(meta('github.graphql.mutate')).toMatchObject({ risk: 'write', generated: false })
  })

  it('runs a query at /graphql and returns data', async () => {
    const h = await harness(connector, {
      routes: service => service.graphql('search', found),
      policy: null,
    })
    const data = await h.run('github.graphql.query', {
      query: SEARCH,
      variables: { q: 'is:pr head:stack-1' },
    })
    expect(data).toEqual({ search: found })
    const [sent] = h.service.requests
    expect(sent?.url.href).toBe('https://api.github.com/graphql')
    expect(sent?.body).toEqual({ query: SEARCH, variables: { q: 'is:pr head:stack-1' } })
    expect(sent?.headers.get('authorization')).toMatch(/^Bearer /)
    h.verify()
  })

  it('refuses a mutation in the query action, with no request', async () => {
    const h = await harness(connector, { policy: null })
    const documents = [
      'mutation { addStar(input: { starrableId: "x" }) { clientMutationId } }',
      // A mutation next to a query, picked by name or not.
      `${SEARCH} mutation Sneaky { addStar(input: { starrableId: "x" }) { clientMutationId } }`,
      // A comment and a string that hide nothing from a parser.
      '# query\nmutation{addStar(input:{starrableId:"query"}){clientMutationId}}',
    ]
    for (const query of documents) {
      await refused(
        h.run('github.graphql.query', { query, operationName: 'Stack' }),
        /has a mutation/,
      )
    }
    await refused(h.run('github.graphql.query', { query: 'subscription { x }' }), /subscription/)
    await refused(h.run('github.graphql.query', { query: 'query {' }), /does not parse/)
    await refused(
      h.run('github.graphql.query', { query: 'fragment F on Issue { id }' }),
      /no operation/,
    )
    expect(h.service.requests).toHaveLength(0)
  })

  it('does not take the word "mutation" in a string for a mutation', async () => {
    const h = await harness(connector, {
      routes: service => service.graphql('search', found),
      policy: null,
    })
    const query =
      '{ search(query: "mutation { addStar }", type: ISSUE, first: 1) { nodes { __typename } } }'
    await expect(h.run('github.graphql.query', { query })).resolves.toEqual({ search: found })
  })

  it('runs a mutation through the write policy only', async () => {
    const query =
      'mutation Star($id: ID!) { addStar(input: { starrableId: $id }) { clientMutationId } }'
    const none = await harness(connector, { policy: null })
    const error = await none
      .run('github.graphql.mutate', { query })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'NO_POLICY')).toBe(true)

    const h = await harness(connector, {
      routes: service => service.graphql('addStar', { clientMutationId: null }),
    })
    await expect(
      h.run('github.graphql.mutate', { query, variables: { id: 'R_1' } }),
    ).resolves.toEqual({
      addStar: { clientMutationId: null },
    })
    await refused(h.run('github.graphql.mutate', { query: SEARCH }), /no mutation/)
  })

  it('throws UPSTREAM for GraphQL errors', async () => {
    const h = await harness(connector, {
      routes: service => service.graphql('search', () => graphqlErrors('Field does not exist')),
      policy: null,
    })
    const error = await h
      .run('github.graphql.query', { query: SEARCH, variables: { q: 'x' } })
      .catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'UPSTREAM')).toBe(true)
    expect(String(error)).toContain('Field does not exist')
  })

  it('uses /api/graphql on a GitHub Enterprise Server', async () => {
    // The fake service has no route outside its base path, so this test has its own client.
    const enterprise = githubConnector({ actions: [], baseUrl: 'https://github.example.com' })
    const action = enterprise.actions.find(candidate => candidate.name === 'github.graphql.query')!
    const urls: string[] = []
    const http = {
      request: async (request: { url: string }) => {
        urls.push(request.url)
        return {
          status: 200,
          headers: new Headers(),
          data: { data: { viewer: { login: 'octocat' } } },
        }
      },
    }
    const context = { connection: { meta: {} }, http, tenant: 'tenant-1', settings: {} }
    await expect(action.run(context as never, { query: '{ viewer { login } }' })).resolves.toEqual({
      viewer: { login: 'octocat' },
    })
    // A stored base URL of the connection wins over the option.
    const stored = { ...context, connection: { meta: { baseUrl: 'https://ghe.other.test' } } }
    await action.run(stored as never, { query: '{ viewer { login } }' })
    expect(urls).toEqual([
      'https://github.example.com/api/graphql',
      'https://ghe.other.test/api/graphql',
    ])
    expect((enterprise.baseUrl as (connection: unknown) => string)({ meta: {} })).toBe(
      'https://github.example.com/api/v3',
    )
  })
})

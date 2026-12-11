// Unit tests of the GraphQL reader. The SDL here is hand-made, not the schema of a real service.
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { GraphqlOperation } from '@biscuit-ts/core'
import { buildSchema, parse, validate } from 'graphql'
import { describe, expect, it } from 'vitest'
import { readGraphql, type GraphqlOptions } from '../src/index.js'

const SDL = /* GraphQL */ `
  scalar DateTime
  scalar JSONObject

  enum Priority {
    LOW
    HIGH
  }

  interface Node {
    id: ID!
  }

  type User implements Node {
    id: ID!
    name: String!
    email: String
    team: Team
    issues(first: Int, after: String): IssueConnection!
  }

  type Team implements Node {
    id: ID!
    key: String!
    lead: User
  }

  type Issue implements Node {
    id: ID!
    title: String!
    priority: Priority
    createdAt: DateTime!
    estimate: Float
    labels: [String!]!
    meta: JSONObject
    oldField: String @deprecated(reason: "Use title.")
    assignee: User
    watchers: [User!]!
    comments(first: Int, after: String): CommentConnection!
    history(limit: Int!): [String!]!
  }

  type Comment {
    id: ID!
    body: String!
  }

  type PageInfo {
    hasNextPage: Boolean!
    hasPreviousPage: Boolean!
    endCursor: String
  }

  type IssueConnection {
    nodes: [Issue!]!
    pageInfo: PageInfo!
  }

  type CommentEdge {
    cursor: String!
    node: Comment!
  }

  type CommentConnection {
    edges: [CommentEdge!]!
    pageInfo: PageInfo!
  }

  type IssuePayload {
    success: Boolean!
    issue: Issue
  }

  type Marker {
    owner: User!
  }

  union SearchResult = Issue | Comment | Team

  input IssueFilter {
    title: String
    priority: Priority
    and: [IssueFilter!]
  }

  input IssueCreateInput {
    title: String!
    teamId: ID!
    priority: Priority = LOW
    dueAt: DateTime
    labelIds: [ID!]
  }

  input Lookup @oneOf {
    id: ID
    key: String
  }

  type Query {
    "One issue."
    issue(id: ID!): Issue!
    issues(first: Int = 50, after: String, filter: IssueFilter): IssueConnection!
    comments(first: Int, after: String): CommentConnection!
    search(term: String!): [SearchResult!]!
    node(id: ID!): Node
    viewerName: String
    marker: Marker
    legacy: String @deprecated(reason: "Gone.")
    find(by: Lookup!): Issue
  }

  type Mutation {
    issueCreate(input: IssueCreateInput!): IssuePayload!
    issueRelationCreate(a: ID!, b: ID!): Boolean!
    issueAddLabel(id: ID!, labelId: ID!): IssuePayload!
    issueArchive(id: ID!, trash: Boolean): IssuePayload!
    issueDelete(id: ID!): Boolean!
    teamKeyRotate(id: ID!): Boolean!
    logout: Boolean!
  }
`

const schema = buildSchema(SDL)

function read(options: Partial<GraphqlOptions> = {}): Record<string, GraphqlOperation> {
  const ops = readGraphql(SDL, { connector: 'acme', ...options })
  return Object.fromEntries(ops.map(op => [op.field, op]))
}

const ops = read()
type Doc = Record<string, unknown>

describe('documents', () => {
  it('writes one action for each query and mutation field', () => {
    expect(Object.keys(ops)).toHaveLength(16)
    expect(Object.values(ops).filter(op => op.operationType === 'query')).toHaveLength(9)
  })

  it('writes documents that parse and validate against the schema', () => {
    for (const depth of [0, 1, 2, 3]) {
      for (const op of Object.values(read({ depth }))) {
        expect(validate(schema, parse(op.document)), `${op.field} at depth ${depth}`).toEqual([])
      }
    }
  })

  it('selects scalars and enums, and one level of nested objects by default', () => {
    expect(ops['issue']?.document).toBe(
      [
        'query Issue($id: ID!) {',
        '  issue(id: $id) {',
        '    id',
        '    title',
        '    priority',
        '    createdAt',
        '    estimate',
        '    labels',
        '    meta',
        '    assignee {',
        '      id',
        '      name',
        '      email',
        '    }',
        '    watchers {',
        '      id',
        '      name',
        '      email',
        '    }',
        '  }',
        '}',
      ].join('\n'),
    )
  })

  it('leaves out deprecated fields, fields with a required argument and nested connections', () => {
    const document = ops['issue']!.document
    expect(document).not.toContain('oldField')
    expect(document).not.toContain('history')
    expect(document).not.toContain('comments')
    expect(read({ deprecatedFields: true })['issue']!.document).toContain('oldField')
  })

  it('follows the depth option', () => {
    expect(read({ depth: 0 })['issue']!.document).not.toContain('assignee')
    expect(read({ depth: 2 })['issue']!.document).toContain(
      'team {\n        id\n        key\n      }',
    )
  })

  it('selects nodes and pageInfo for a connection', () => {
    const document = ops['issues']!.document
    expect(document).toContain('query Issues($first: Int, $after: String, $filter: IssueFilter) {')
    expect(document).toContain('issues(first: $first, after: $after, filter: $filter) {')
    expect(document).toContain('    nodes {\n      id\n      title')
    expect(document).toContain('      assignee {\n        id')
    expect(document).toContain('    pageInfo {\n      hasNextPage\n      endCursor\n    }')
  })

  it('selects edges, cursor and node when a connection has no nodes field', () => {
    expect(ops['comments']!.document).toContain(
      '    edges {\n      cursor\n      node {\n        id\n        body\n      }\n    }',
    )
  })

  it('selects __typename and a fragment for each member of a union', () => {
    const document = ops['search']!.document
    expect(document).toContain('    __typename\n    ... on Issue {\n      id\n      title')
    expect(document).toContain('    ... on Comment {\n      id\n      body\n    }')
    expect(document).toContain('    ... on Team {\n      id\n      key')
  })

  it('selects __typename on an interface and on a type with no scalar', () => {
    expect(ops['node']!.document).toContain('  node(id: $id) {\n    __typename\n    id\n  }')
    expect(read({ depth: 0 })['marker']!.document).toContain('  marker {\n    __typename\n  }')
  })

  it('writes no selection set for a scalar', () => {
    expect(ops['viewerName']!.document).toBe('query ViewerName {\n  viewerName\n}')
    expect(ops['logout']!.document).toBe('mutation Logout {\n  logout\n}')
  })

  it('selects the payload of a mutation', () => {
    expect(ops['issueCreate']!.document).toContain(
      'mutation IssueCreate($input: IssueCreateInput!) {\n  issueCreate(input: $input) {\n    success\n    issue {\n      id',
    )
  })
})

describe('names, risk and metadata', () => {
  it('names queries and mutations', () => {
    expect(Object.fromEntries(Object.values(ops).map(op => [op.field, op.name]))).toMatchObject({
      issue: 'acme.issue.get',
      issues: 'acme.issues.list',
      search: 'acme.search.get',
      issueCreate: 'acme.issue.create',
      issueRelationCreate: 'acme.issueRelation.create',
      issueAddLabel: 'acme.issue.addLabel',
      issueArchive: 'acme.issue.archive',
      teamKeyRotate: 'acme.teamKey.rotate',
      logout: 'acme.logout.run',
    })
    expect(new Set(Object.values(ops).map(op => op.name)).size).toBe(16)
  })

  it('gives read to queries, destructive to delete and archive, write to the rest', () => {
    expect(ops['issues']!.risk).toBe('read')
    expect(ops['issueCreate']!.risk).toBe('write')
    expect(ops['issueAddLabel']!.risk).toBe('write')
    expect(ops['issueArchive']!.risk).toBe('destructive')
    expect(ops['issueDelete']!.risk).toBe('destructive')
    expect(
      read({ risk: op => (op.field === 'issueCreate' ? 'public' : undefined) })['issueCreate']!
        .risk,
    ).toBe('public')
  })

  it('sets the parity id, the description, deprecated and generated', () => {
    expect(ops['issue']).toMatchObject({
      kind: 'graphql',
      operation: 'Query.issue',
      description: 'One issue.',
      title: 'Issue',
      generated: true,
      connector: 'acme',
      field: 'issue',
    })
    expect(ops['issueCreate']).toMatchObject({
      operation: 'Mutation.issueCreate',
      description: 'Runs the issueCreate mutation.',
      title: 'Issue create',
    })
    expect(ops['legacy']!.deprecated).toBe(true)
    expect(ops['issue']).not.toHaveProperty('deprecated')
  })

  it('filters with include and exclude', () => {
    expect(Object.keys(read({ include: ['Mutation.*'] }))).toHaveLength(7)
    expect(Object.keys(read({ exclude: [/^Mutation\./, 'legacy'] }))).toHaveLength(8)
    expect(Object.keys(read({ include: op => op.returnType === 'Boolean!' }))).toHaveLength(4)
  })

  it('finds Relay pagination', () => {
    expect(ops['issues']!.pagination).toEqual({
      style: 'cursor',
      cursorParam: 'after',
      nextPath: 'pageInfo.endCursor',
      itemsPath: 'nodes',
      hasMorePath: 'pageInfo.hasNextPage',
    })
    expect(ops['comments']!.pagination).toMatchObject({ itemsPath: 'edges' })
    expect(ops['issue']!.pagination).toBeUndefined()
  })
})

describe('schemas', () => {
  const ajv = new Ajv2020({ strict: false, strictSchema: true, validateFormats: false })

  it('builds the input from the arguments: required, defaults, null', () => {
    expect(ops['issues']!.input).toMatchObject({
      type: 'object',
      properties: {
        first: { type: ['integer', 'null'], default: 50 },
        after: { type: ['string', 'null'] },
        filter: { anyOf: [{ $ref: '#/$defs/IssueFilter' }, { type: 'null' }] },
      },
      additionalProperties: false,
    })
    expect(ops['issues']!.input).not.toHaveProperty('required')
    expect(ops['issue']!.input).toEqual({
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    })
  })

  it('bundles input objects and enums into $defs, also a type that points at itself', () => {
    const defs = ops['issues']!.input['$defs'] as Record<string, Doc>
    expect(Object.keys(defs)).toEqual(['IssueFilter', 'Priority'])
    expect(defs['Priority']).toEqual({ type: 'string', enum: ['LOW', 'HIGH'] })
    expect((defs['IssueFilter']?.['properties'] as Doc)['and']).toEqual({
      type: ['array', 'null'],
      items: { $ref: '#/$defs/IssueFilter' },
    })
    const create = ops['issueCreate']!.input['$defs'] as Record<string, Doc>
    expect(create['IssueCreateInput']?.['required']).toEqual(['title', 'teamId'])
    expect(
      (create['IssueCreateInput']?.['properties'] as Record<string, Doc>)['priority']?.['default'],
    ).toBe('LOW')
  })

  it('writes inputs that a validator accepts and applies', () => {
    const validate = ajv.compile(ops['issueCreate']!.input)
    expect(
      validate({
        input: { title: 'a', teamId: 't', priority: 'HIGH', dueAt: null, labelIds: ['x'] },
      }),
    ).toBe(true)
    expect(validate({ input: { title: 'a' } })).toBe(false)
    expect(validate({ input: { title: 'a', teamId: 't', priority: 'NOPE' } })).toBe(false)
    expect(validate({ input: { title: 'a', teamId: 't', extra: 1 } })).toBe(false)
    const filter = ajv.compile(ops['issues']!.input)
    expect(filter({ filter: { and: [{ and: [{ title: 'x' }] }] } })).toBe(true)
    expect(filter({ filter: { and: [{ and: [{ title: 1 }] }] } })).toBe(false)
    const lookup = ajv.compile(ops['find']!.input)
    expect(lookup({ by: { id: '1' } })).toBe(true)
    expect(lookup({ by: { id: '1', key: 'K' } })).toBe(false)
  })

  it('builds the output from the selection', () => {
    const validate = ajv.compile(ops['issue']!.output!)
    const issue = {
      id: '1',
      title: 't',
      priority: null,
      createdAt: '2026-01-01T00:00:00Z',
      estimate: 1.5,
      labels: [],
      meta: { a: 1 },
      assignee: null,
      watchers: [{ id: 'u', name: 'n', email: null }],
    }
    expect(validate(issue)).toBe(true)
    expect(validate({ ...issue, priority: 'NOPE' })).toBe(false)
    expect(validate({ ...issue, watchers: [{ id: 'u' }] })).toBe(false)
    const page = ajv.compile(ops['issues']!.output!)
    expect(page({ nodes: [issue], pageInfo: { hasNextPage: false, endCursor: null } })).toBe(true)
    expect(page({ nodes: [issue] })).toBe(false)
    const search = ajv.compile(ops['search']!.output!)
    expect(search([{ __typename: 'Comment', id: 'c', body: 'b' }])).toBe(true)
    expect(search([{ __typename: 'Other' }])).toBe(false)
    expect(ops['viewerName']!.output).toEqual({ type: ['string', 'null'] })
    expect(read({ output: false })['issue']).not.toHaveProperty('output')
  })

  it('takes the schema of a custom scalar from the options', () => {
    const custom = read({ scalars: { JSONObject: { type: 'object' } } })['issue']!.output!
    expect((custom['properties'] as Doc)['meta']).toEqual({ type: ['object', 'null'] })
    expect((ops['issue']!.output!['properties'] as Doc)['meta']).toEqual({})
  })
})

describe('unions with a field of two types', () => {
  it('leaves the field out of the later member, so the document validates', () => {
    const sdl = `
      type A { id: ID! size: Int! }
      type B { id: ID! size: String }
      union AB = A | B
      type Query { things: [AB!]! }
    `
    const [op] = readGraphql(sdl, { connector: 'x' })
    expect(validate(buildSchema(sdl), parse(op!.document))).toEqual([])
    expect(op!.document).toContain('... on B {\n      id\n    }')
  })
})

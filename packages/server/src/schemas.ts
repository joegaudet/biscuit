// JSON Schemas of the API. `routes.ts` uses them, and so does the OpenAPI document.
// They follow `@biscuit-ts/core` `types.ts` by hand: change both together.
import type { JsonSchema } from '@biscuit-ts/core'

const string = { type: 'string' } as const
const strings = { type: 'array', items: string } as const
const time = { type: 'string', description: 'An ISO 8601 time.' } as const
const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` })

export const RISKS = ['read', 'write', 'destructive', 'public'] as const
export const KINDS = ['user', 'install'] as const
export const APPROVAL_STATES = ['pending', 'approved', 'rejected', 'expired', 'failed'] as const

const recordRef: JsonSchema = {
  type: 'object',
  required: ['connector', 'type', 'id'],
  additionalProperties: false,
  properties: { connector: string, type: string, id: string },
}

/** The body of `POST /query`. It has no `$ref`, so the handler can check a body with it. */
export const querySchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    connectors: { ...strings, description: 'Limit to these connectors.' },
    type: { ...string, description: 'A native type, or a shared type with `shared: true`.' },
    shared: { type: 'boolean' },
    where: {
      type: 'object',
      description: 'Equality filters on dot paths of `data`.',
      additionalProperties: true,
    },
    search: string,
    ids: strings,
    linkedTo: recordRef,
    updatedSince: time,
    limit: { type: 'integer', minimum: 1 },
    cursor: string,
    order: { enum: ['updated-desc', 'updated-asc', 'relevance'] },
  },
}

export const runBodySchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    input: { description: 'The input of the action. Default: `{}`.' },
    connectionId: { ...string, description: 'The connection to use.' },
  },
}

export const rejectBodySchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { reason: { type: 'string', maxLength: 2000 } },
}

/** Non-secret settings of one connection. Core also limits the size (2000 characters of JSON). */
const connectionSettings: JsonSchema = {
  type: 'object',
  description:
    'Non-secret settings of this one connection, for example a base URL. They are merged over the settings of the connector for the auth of this connection. Never a secret: for OAuth they travel in the signed state.',
  additionalProperties: true,
  maxProperties: 50,
}

export const startBodySchema: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { kind: { enum: [...KINDS] }, settings: connectionSettings },
}

export const tokenBodySchema: JsonSchema = {
  type: 'object',
  required: ['token'],
  additionalProperties: false,
  properties: {
    token: { type: 'string', minLength: 1, description: 'The token or API key. Write only.' },
    kind: { enum: [...KINDS] },
    extra: {
      type: 'object',
      description: 'Other secret values of the connection. Write only.',
      additionalProperties: string,
    },
    settings: connectionSettings,
  },
}

const caller: JsonSchema = {
  type: 'object',
  required: ['tenant'],
  properties: { tenant: string, userId: string, agent: string, claims: { type: 'object' } },
}

const rateLimit: JsonSchema = {
  type: 'object',
  properties: { limit: { type: 'number' }, remaining: { type: 'number' }, resetAt: time },
}

const connection: JsonSchema = {
  type: 'object',
  description: 'One grant to one service. It never holds a token.',
  required: [
    'id',
    'tenant',
    'connector',
    'kind',
    'account',
    'status',
    'scopes',
    'meta',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: string,
    tenant: string,
    connector: string,
    kind: { enum: [...KINDS] },
    userId: string,
    account: string,
    accountLabel: string,
    status: { enum: ['connecting', 'backfill', 'live', 'degraded', 'needs-reauth', 'removed'] },
    scopes: strings,
    meta: { type: 'object' },
    createdAt: time,
    updatedAt: time,
  },
}

const approval: JsonSchema = {
  type: 'object',
  required: ['id', 'tenant', 'action', 'connectionId', 'caller', 'risk', 'state', 'createdAt'],
  properties: {
    id: string,
    tenant: string,
    action: string,
    input: {},
    connectionId: string,
    caller: ref('Caller'),
    risk: { enum: [...RISKS] },
    reason: string,
    state: { enum: [...APPROVAL_STATES] },
    createdAt: time,
    decidedAt: time,
    decidedBy: string,
    result: {},
    error: string,
  },
}

const actionMeta: JsonSchema = {
  type: 'object',
  required: ['name', 'connector', 'title', 'description', 'risk', 'input'],
  properties: {
    name: { ...string, description: '`<connector>.<group>.<verb>`.' },
    connector: string,
    title: string,
    description: string,
    risk: { enum: [...RISKS] },
    input: { type: 'object', description: 'The JSON Schema of the input.' },
    output: { type: 'object', description: 'The JSON Schema of the output.' },
    identities: { type: 'array', items: { enum: [...KINDS] } },
    scopes: strings,
    generated: { type: 'boolean' },
    operation: string,
    deprecated: { type: 'boolean' },
  },
}

const storedRecord: JsonSchema = {
  type: 'object',
  required: ['connector', 'type', 'id', 'data', 'tenant', 'connectionId', 'syncedAt'],
  properties: {
    connector: string,
    type: string,
    id: string,
    data: { description: 'The record in the shape of the service.' },
    url: string,
    text: string,
    title: string,
    updatedAt: time,
    deleted: { type: 'boolean' },
    shared: {
      type: 'object',
      description: 'The shared record: person, message, thread, work-item, repo or event.',
      required: ['type'],
      properties: { type: { enum: ['person', 'message', 'thread', 'work-item', 'repo', 'event'] } },
    },
    scope: string,
    tenant: string,
    connectionId: string,
    syncedAt: time,
    score: { type: 'number' },
  },
}

const link: JsonSchema = {
  type: 'object',
  required: ['from', 'to', 'relation', 'source'],
  properties: { from: ref('RecordRef'), to: ref('RecordRef'), relation: string, source: string },
}

const syncState: JsonSchema = {
  type: 'object',
  description: 'The state of one sync resource. The cursor is not in the response.',
  required: ['connectionId', 'resource', 'phase', 'records'],
  properties: {
    connectionId: string,
    resource: string,
    phase: { enum: ['backfill', 'poll'] },
    lastRunAt: time,
    nextRunAt: time,
    error: string,
    records: { type: 'integer' },
  },
}

const connectorSummary: JsonSchema = {
  type: 'object',
  required: [
    'id',
    'name',
    'auth',
    'actions',
    'risks',
    'types',
    'nativeTypes',
    'connections',
    'webhooks',
  ],
  properties: {
    id: string,
    name: string,
    description: string,
    auth: {
      type: 'array',
      items: {
        type: 'object',
        required: ['index', 'type', 'kind', 'flow'],
        properties: {
          index: { type: 'integer' },
          type: { enum: ['oauth2', 'token', 'custom'] },
          kind: { enum: [...KINDS] },
          label: string,
          flow: {
            enum: ['redirect', 'token', 'none'],
            description: '`redirect`: use `start`. `token`: use `token`.',
          },
        },
      },
    },
    actions: { type: 'integer', description: 'The number of actions.' },
    risks: {
      type: 'object',
      description: 'The number of actions for each risk.',
      required: [...RISKS],
      properties: Object.fromEntries(RISKS.map(risk => [risk, { type: 'integer' }])),
    },
    types: { type: 'integer', description: 'The number of native types.' },
    nativeTypes: {
      type: 'array',
      description:
        'The native types of the connector. `shared` is the shared type that a native type maps onto.',
      items: {
        type: 'object',
        required: ['name', 'title'],
        properties: {
          name: { ...string, description: 'For example `pull_request`.' },
          title: string,
          shared: { enum: ['person', 'message', 'thread', 'work-item', 'repo', 'event'] },
        },
      },
    },
    connections: { type: 'integer', description: 'The connections of the tenant of the caller.' },
    webhooks: { type: 'boolean' },
    webhookUrl: { ...string, description: 'Give this URL to the service.' },
    callbackUrl: { ...string, description: 'The OAuth redirect URL to register.' },
  },
}

const problem: JsonSchema = {
  type: 'object',
  description: 'An RFC 9457 problem.',
  required: ['type', 'title', 'status', 'code'],
  properties: {
    type: string,
    title: string,
    status: { type: 'integer' },
    detail: string,
    code: {
      ...string,
      description: 'A `BiscuitError` code, or a code of the server such as `UNAUTHENTICATED`.',
    },
    errors: {
      type: 'array',
      description: 'The issues of an invalid input.',
      items: {
        type: 'object',
        required: ['path', 'message'],
        properties: { path: string, message: string },
      },
    },
    upstreamStatus: { type: 'integer', description: 'The HTTP status of the service.' },
    rateLimit: ref('RateLimit'),
  },
}

const runResult: JsonSchema = {
  oneOf: [
    {
      type: 'object',
      required: ['status'],
      properties: { status: { const: 'done' }, output: {}, rateLimit: ref('RateLimit') },
    },
    {
      type: 'object',
      required: ['status', 'approval'],
      properties: { status: { const: 'pending' }, approval: ref('Approval') },
    },
  ],
}

export const components: Readonly<Record<string, JsonSchema>> = {
  ActionMeta: actionMeta,
  Approval: approval,
  Caller: caller,
  Connection: connection,
  ConnectorSummary: connectorSummary,
  Link: link,
  Problem: problem,
  Query: querySchema,
  RateLimit: rateLimit,
  RecordRef: recordRef,
  RunResult: runResult,
  StoredRecord: storedRecord,
  SyncState: syncState,
}

const object = (required: string[], properties: Record<string, JsonSchema>): JsonSchema => ({
  type: 'object',
  required,
  properties,
})
const list = (name: string): JsonSchema => ({ type: 'array', items: ref(name) })

/** The response bodies, by name. */
export const responses = {
  health: object(['status'], { status: { const: 'ok' } }),
  connectors: object(['connectors'], { connectors: list('ConnectorSummary') }),
  actions: object(['actions', 'total'], {
    actions: list('ActionMeta'),
    total: { type: 'integer', description: 'The number of actions that match.' },
    cursor: { ...string, description: 'Pass it to get the next page. Absent on the last page.' },
  }),
  action: object(['action'], { action: ref('ActionMeta') }),
  run: ref('RunResult'),
  queryPage: object(['records'], { records: list('StoredRecord'), cursor: string }),
  record: object(['record'], { record: ref('StoredRecord') }),
  links: object(['links'], { links: list('Link') }),
  approvals: object(['approvals'], { approvals: list('Approval') }),
  approval: object(['approval'], { approval: ref('Approval') }),
  connections: object(['connections'], { connections: list('Connection') }),
  connection: object(['connection'], { connection: ref('Connection') }),
  connectionDetail: object(['connection', 'sync'], {
    connection: ref('Connection'),
    sync: list('SyncState'),
  }),
  start: object(['url'], {
    url: { ...string, description: 'Send the browser to this URL.' },
  }),
} as const satisfies Record<string, JsonSchema>

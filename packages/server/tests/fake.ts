// A small fake service ("acme") and a fake `fetch`, adapted from packages/core/tests/fake.ts.
// Each response shape here is synthetic: it belongs to no real service.
import { createHmac } from 'node:crypto'
import {
  actionsFrom,
  BiscuitError,
  defineAction,
  defineConnector,
  type Change,
  type Connector,
  type MirrorRecord,
  type OperationManifest,
  type Person,
} from '@biscuit-ts/core'

export interface FakeCall {
  readonly url: URL
  readonly method: string
  readonly headers: Headers
  readonly body: unknown
  readonly text: string | undefined
  readonly form: FormData | undefined
}

export type FakeHandler = (call: FakeCall) => Response | undefined | Promise<Response | undefined>

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
  })
}

/** A `fetch` that records each call and answers from the handler. No network. */
export function fakeFetch(handler: FakeHandler): { fetch: typeof fetch; calls: FakeCall[] } {
  const calls: FakeCall[] = []
  const fetchImpl = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const raw = init.body
    const text = typeof raw === 'string' ? raw : undefined
    let body: unknown = text
    const headers = new Headers(init.headers)
    if (text !== undefined && (headers.get('content-type') ?? '').includes('json')) {
      body = JSON.parse(text)
    } else if (text !== undefined && (headers.get('content-type') ?? '').includes('urlencoded')) {
      body = Object.fromEntries(new URLSearchParams(text))
    }
    const call: FakeCall = {
      url,
      method: init.method ?? 'GET',
      headers,
      body,
      text,
      form: raw instanceof FormData ? raw : undefined,
    }
    calls.push(call)
    const response = await handler(call)
    return response ?? json({ message: 'no fake route' }, { status: 404 })
  }
  return { fetch: fetchImpl as typeof fetch, calls }
}

export const BASE = 'https://api.acme.test/v1'
export const WEBHOOK_SECRET = 'whsec-acme-0123456789'

export const manifest: OperationManifest[] = [
  {
    kind: 'rest',
    name: 'acme.issues.list',
    connector: 'acme',
    title: 'List issues',
    description: 'Lists the issues of a repo.',
    risk: 'read',
    method: 'GET',
    path: '/repos/{repo}/issues',
    params: { repo: 'path', state: 'query', page: 'query', per_page: 'query' },
    pagination: { style: 'page', pageParam: 'page', sizeParam: 'per_page' },
    input: {
      type: 'object',
      required: ['repo'],
      additionalProperties: false,
      properties: {
        repo: { type: 'string' },
        state: { enum: ['open', 'closed'] },
        page: { type: 'integer', minimum: 1 },
        per_page: { type: 'integer' },
      },
    },
  },
  {
    kind: 'rest',
    name: 'acme.issues.get',
    connector: 'acme',
    title: 'Get an issue',
    description: 'Reads one issue.',
    risk: 'read',
    method: 'GET',
    path: '/issues/{id}',
    params: { id: 'path' },
    input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    kind: 'rest',
    name: 'acme.issues.create',
    connector: 'acme',
    title: 'Create an issue',
    description: 'Creates an issue in a repo.',
    risk: 'write',
    method: 'POST',
    path: '/repos/{repo}/issues',
    params: { repo: 'path', 'Idempotency-Key': 'header', notify: 'query' },
    input: {
      type: 'object',
      required: ['repo', 'title'],
      properties: {
        repo: { type: 'string' },
        title: { type: 'string', minLength: 1 },
        labels: { type: 'array', items: { type: 'string' } },
        notify: { type: 'boolean' },
        'Idempotency-Key': { type: 'string' },
      },
    },
  },
  {
    kind: 'rest',
    name: 'acme.issues.delete',
    connector: 'acme',
    title: 'Delete an issue',
    description: 'Deletes an issue. Only an install can do it.',
    risk: 'destructive',
    identities: ['install'],
    method: 'DELETE',
    path: '/issues/{id}',
    params: { id: 'path' },
    input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
  {
    kind: 'rest',
    name: 'acme.messages.post',
    connector: 'acme',
    title: 'Post a message',
    description: 'Posts a message that other people see.',
    risk: 'public',
    method: 'POST',
    path: '/messages',
    params: {},
    encoding: 'form',
    input: {
      type: 'object',
      required: ['channel', 'text'],
      properties: { channel: { type: 'string' }, text: { type: 'string' } },
    },
  },
  {
    kind: 'rest',
    name: 'acme.files.upload',
    connector: 'acme',
    title: 'Upload a file',
    description: 'Uploads a file.',
    risk: 'write',
    method: 'POST',
    path: '/files',
    params: {},
    encoding: 'multipart',
    input: { type: 'object', properties: { name: { type: 'string' }, tags: { type: 'array' } } },
  },
  {
    kind: 'rest',
    name: 'acme.labels.replace',
    connector: 'acme',
    title: 'Replace labels',
    description: 'Replaces the labels of an issue.',
    risk: 'write',
    method: 'PUT',
    path: '/issues/{id}/labels',
    params: { id: 'path' },
    bodyKey: 'labels',
    input: {
      type: 'object',
      required: ['id', 'labels'],
      properties: { id: { type: 'string' }, labels: { type: 'array', items: { type: 'string' } } },
    },
  },
  {
    kind: 'rest',
    name: 'acme.events.list',
    connector: 'acme',
    title: 'List events',
    description: 'Lists events, with Link header paging.',
    risk: 'read',
    method: 'GET',
    path: '/events',
    params: { per_page: 'query' },
    pagination: { style: 'link-header' },
    input: { type: 'object', properties: { per_page: { type: 'integer' } } },
  },
  {
    kind: 'graphql',
    name: 'acme.search.issues',
    connector: 'acme',
    title: 'Search issues',
    description: 'Searches issues with GraphQL.',
    risk: 'read',
    operationType: 'query',
    document:
      'query Search($q: String!, $after: String) { search(q: $q, after: $after) { nodes { id } pageInfo { endCursor hasNextPage } } }',
    field: 'search',
    pagination: {
      style: 'cursor',
      cursorParam: 'after',
      nextPath: 'pageInfo.endCursor',
      itemsPath: 'nodes',
      hasMorePath: 'pageInfo.hasNextPage',
    },
    input: {
      type: 'object',
      required: ['q'],
      properties: { q: { type: 'string' }, after: { type: 'string' } },
    },
  },
  {
    kind: 'graphql',
    name: 'acme.issues.close',
    connector: 'acme',
    title: 'Close an issue',
    description: 'Closes an issue with a GraphQL mutation.',
    risk: 'write',
    operationType: 'mutation',
    document: 'mutation Close($id: ID!) { closeIssue(id: $id) { id state } }',
    field: 'closeIssue',
    input: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  },
]

export function issueRecord(id: string, extra: Partial<MirrorRecord> = {}): MirrorRecord {
  return {
    connector: 'acme',
    type: 'issue',
    id,
    data: { id, title: `Issue ${id}`, state: 'open', labels: ['bug'] },
    title: `Issue ${id}`,
    text: `Issue ${id}`,
    url: `https://acme.test/issues/${id}`,
    updatedAt: '2026-12-01T00:00:00.000Z',
    scope: 'repo-a',
    shared: {
      type: 'work-item',
      title: `Issue ${id}`,
      state: 'open',
      kind: 'issue',
      key: `ACME-${id}`,
    },
    ...extra,
  }
}

export function personRecord(
  connector: string,
  id: string,
  person: Partial<Person> = {},
  extra: Partial<MirrorRecord> = {},
): MirrorRecord {
  return {
    connector,
    type: 'user',
    id,
    data: { id },
    shared: { type: 'person', name: `User ${id}`, ...person },
    ...extra,
  }
}

export function sign(rawBody: string, secret = WEBHOOK_SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`
}

export function acme(overrides: Partial<Connector> = {}): Connector {
  return defineConnector({
    id: 'acme',
    name: 'Acme',
    baseUrl: BASE,
    headers: { 'x-acme-version': '2' },
    auth: [
      {
        type: 'oauth2',
        kind: 'user',
        authorizeUrl: 'https://acme.test/oauth/authorize',
        tokenUrl: 'https://acme.test/oauth/token',
        scopes: ['read', 'write'],
        secrets: ['clientId', 'clientSecret'],
        pkce: true,
        extraAuthorizeParams: { prompt: 'consent' },
        async identify(context, token) {
          const { baseUrl } = context.settings
          return {
            account: String(token.account),
            accountLabel: 'Octo',
            // A setting of this one connection, when the connect call gave one.
            ...(baseUrl === undefined ? {} : { meta: { baseUrl } }),
          }
        },
      },
      {
        type: 'token',
        kind: 'install',
        label: 'Bot token',
        secrets: [],
        async identify(context, credentials) {
          const response = await context.fetch(`${BASE}/whoami`, {
            headers: { authorization: `Bearer ${credentials.accessToken}` },
          })
          if (!response.ok) throw new BiscuitError('UPSTREAM', 'The token is not valid.')
          const body = (await response.json()) as { team: string }
          const { baseUrl } = context.settings
          return {
            account: body.team,
            meta: { teamId: body.team, ...(baseUrl === undefined ? {} : { baseUrl }) },
          }
        },
      },
      {
        type: 'custom',
        kind: 'install',
        label: 'App install',
        secrets: ['appKey'],
        startUrl: (_context, state) => `https://acme.test/apps/biscuit/install?state=${state}`,
        async complete(context, params) {
          await context.secret('appKey')
          return {
            credentials: { accessToken: `inst-token-${params.installation_id}` },
            identity: { account: `team-${params.installation_id}` },
          }
        },
        async refresh(_context, connection) {
          return {
            accessToken: `inst-token-fresh-${connection.account}`,
            expiresAt: '2030-01-01T00:00:00.000Z',
          }
        },
      },
    ],
    actions: [
      ...actionsFrom(manifest),
      defineAction({
        name: 'acme.echo',
        connector: 'acme',
        title: 'Echo',
        description: 'Returns the input and the tenant.',
        risk: 'read',
        input: { type: 'object' },
        async run(context, input) {
          return { input, tenant: context.tenant, settings: context.settings }
        },
      }),
    ],
    types: [
      { name: 'issue', title: 'Issue', shared: 'work-item' },
      { name: 'user', title: 'User', shared: 'person' },
    ],
    rateLimit({ headers }) {
      const remaining = headers.get('x-ratelimit-remaining')
      if (remaining === null) return undefined
      const reset = headers.get('x-ratelimit-reset')
      return {
        remaining: Number(remaining),
        ...(reset === null ? {} : { resetAt: new Date(Number(reset) * 1000).toISOString() }),
      }
    },
    webhooks: {
      async verify(request, context) {
        const secret = await context.secret('webhookSecret')
        if (request.headers['x-acme-signature'] !== sign(request.rawBody, secret)) {
          throw new BiscuitError('WEBHOOK_SIGNATURE', 'The signature does not match.')
        }
        const body = JSON.parse(request.rawBody) as { type?: string; challenge?: string }
        if (body.type === 'challenge') {
          return {
            response: { status: 200, body: String(body.challenge), contentType: 'text/plain' },
          }
        }
        return undefined
      },
      deliveryId: request => request.headers['x-acme-delivery'],
      account: request => (JSON.parse(request.rawBody) as { account?: string }).account,
      async changes(request) {
        const body = JSON.parse(request.rawBody) as { changes?: Change[]; fail?: boolean }
        if (body.fail) throw new Error('changes failed')
        return body.changes ?? []
      },
    },
    sync: [
      {
        name: 'issues',
        types: ['issue'],
        async pull() {
          return { changes: [], done: true }
        },
        async fetch(context, ref) {
          try {
            const response = await context.http.request<{ id: string; title: string }>({
              url: `/issues/${ref.id}`,
            })
            return issueRecord(response.data.id, { title: response.data.title })
          } catch (error) {
            if (error instanceof BiscuitError && error.status === 404) return undefined
            throw error
          }
        },
      },
    ],
    references: [
      {
        pattern: /https:\/\/acme\.test\/issues\/(\d+)/g,
        resolve: match => ({ connector: 'acme', type: 'issue', id: String(match[1]) }),
      },
      {
        pattern: /\bACME-(\d+)\b/g,
        resolve: match =>
          match[1] === '0' ? undefined : { connector: 'acme', type: 'issue', id: String(match[1]) },
      },
    ],
    ...overrides,
  })
}

/** A second connector, to test links across two services. */
export function chat(): Connector {
  return defineConnector({
    id: 'chat',
    name: 'Chat',
    baseUrl: 'https://chat.test/api',
    auth: [
      {
        type: 'token',
        kind: 'install',
        label: 'Bot token',
        secrets: [],
        identify: async () => ({ account: 'workspace-1' }),
      },
    ],
    actions: [],
    types: [
      { name: 'message', title: 'Message', shared: 'message' },
      { name: 'user', title: 'User', shared: 'person' },
    ],
  })
}

const SECRETS: Record<string, string> = {
  'acme.clientId': 'client-id-1',
  'acme.clientSecret': 'client-secret-XYZ',
  'acme.webhookSecret': WEBHOOK_SECRET,
  'acme.appKey': 'app-key-1',
}

export const secrets = async (connector: string, name: string): Promise<string | undefined> =>
  SECRETS[`${connector}.${name}`]

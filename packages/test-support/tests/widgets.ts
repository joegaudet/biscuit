// "Widgets": a service that does not exist. Each payload here is hand-made for the self-test
// of the kit. It proves nothing about a real service.
import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  actionsFrom,
  BiscuitError,
  defineAction,
  type Action,
  type AuthSpec,
  type Connector,
  type MirrorRecord,
  type NativeType,
  type OperationManifest,
  type Reference,
  type SyncResource,
  type WebhookSpec,
} from '@biscuit-ts/core'
import { cursorPages, reply, type ConformanceOptions, type FakeService } from '../src/index.js'

export const BASE = 'https://api.widgets.test/v1'
export const WEBHOOK_SECRET = 'widgets-webhook-secret-4411'

export interface Item {
  id: string
  title: string
  body: string
  state: 'open' | 'closed'
  updated_at: string
  account: string
}

export const ITEMS: Item[] = [1, 2, 3, 4, 5].map(number => ({
  id: String(number),
  title: `Widget ${number}`,
  body: `The body of widget ${number}.`,
  state: number % 2 === 0 ? 'closed' : 'open',
  updated_at: `2026-12-0${number}T10:00:00Z`,
  account: 'acct-1',
}))

export function toRecord(item: Item): MirrorRecord {
  return {
    connector: 'widgets',
    type: 'item',
    id: item.id,
    data: { ...item },
    url: `https://widgets.test/items/${item.id}`,
    title: item.title,
    text: `${item.title}\n${item.body}`,
    updatedAt: new Date(item.updated_at).toISOString(),
    scope: item.account,
    shared: {
      type: 'work-item',
      title: item.title,
      body: item.body,
      key: `WID-${item.id}`,
      state: item.state === 'open' ? 'open' : 'done',
      kind: 'widget',
    },
  }
}

const idInput = { type: 'object', required: ['id'], properties: { id: { type: 'string' } } }

export const manifest: OperationManifest[] = [
  {
    kind: 'rest',
    name: 'widgets.items.list',
    connector: 'widgets',
    title: 'List items',
    description: 'Lists the items of the account, one page at a time.',
    risk: 'read',
    operation: 'listItems',
    method: 'GET',
    path: '/items',
    params: { cursor: 'query', limit: 'query' },
    input: {
      type: 'object',
      properties: { cursor: { type: 'string' }, limit: { type: 'integer', minimum: 1 } },
    },
  },
  {
    kind: 'rest',
    name: 'widgets.items.get',
    connector: 'widgets',
    title: 'Get an item',
    description: 'Reads one item by its id.',
    risk: 'read',
    operation: 'getItem',
    method: 'GET',
    path: '/items/{id}',
    params: { id: 'path' },
    input: idInput,
  },
  {
    kind: 'rest',
    name: 'widgets.items.create',
    connector: 'widgets',
    title: 'Create an item',
    description: 'Creates an item with a title.',
    risk: 'write',
    operation: 'createItem',
    method: 'POST',
    path: '/items',
    params: {},
    input: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } },
  },
  {
    kind: 'rest',
    name: 'widgets.items.delete',
    connector: 'widgets',
    title: 'Delete an item',
    description: 'Deletes an item. This cannot be undone.',
    risk: 'destructive',
    operation: 'deleteItem',
    method: 'DELETE',
    path: '/items/{id}',
    params: { id: 'path' },
    input: idInput,
  },
  {
    kind: 'rest',
    name: 'widgets.items.search',
    connector: 'widgets',
    title: 'Search items',
    description: 'Searches the items. The query goes in a POST body.',
    risk: 'read',
    operation: 'searchItems',
    method: 'POST',
    path: '/items/search',
    params: {},
    input: { type: 'object', required: ['query'], properties: { query: { type: 'string' } } },
  },
  {
    kind: 'graphql',
    name: 'widgets.graph.item',
    connector: 'widgets',
    title: 'Get an item with GraphQL',
    description: 'Reads the id and the title of one item.',
    risk: 'read',
    operationType: 'query',
    document: 'query Item($id: ID!) { item(id: $id) { id title } }',
    field: 'item',
    input: idInput,
  },
]

async function whoami(fetchImpl: typeof fetch, token: string | undefined) {
  const response = await fetchImpl(`${BASE}/me`, { headers: { authorization: `Bearer ${token}` } })
  if (!response.ok) throw new BiscuitError('UPSTREAM', 'The token is not valid.')
  const body = (await response.json()) as { account: string; name: string }
  return { account: body.account, accountLabel: body.name }
}

function signature(rawBody: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`
}

interface Parts {
  auth: AuthSpec[]
  actions: Action[]
  types: NativeType[]
  webhooks: WebhookSpec | undefined
  sync: SyncResource[]
  references: Reference[]
  skipped: Record<string, string>
}

/** The good connector. `patch` breaks one part of it. */
export function widgets(patch: (parts: Parts) => void = () => undefined): Connector {
  const parts: Parts = {
    auth: [
      {
        type: 'oauth2',
        kind: 'user',
        authorizeUrl: 'https://widgets.test/oauth/authorize',
        tokenUrl: 'https://widgets.test/oauth/token',
        scopes: ['items'],
        secrets: ['clientId', 'clientSecret'],
        identify: (context, token) => whoami(context.fetch, String(token.access_token)),
      },
      {
        type: 'token',
        kind: 'install',
        label: 'API key',
        secrets: [],
        identify: (context, credentials) => whoami(context.fetch, credentials.accessToken),
      },
    ],
    actions: [
      ...actionsFrom(manifest),
      defineAction({
        name: 'widgets.account.describe',
        connector: 'widgets',
        title: 'Describe the account',
        description: 'Returns the id and the name of the account.',
        risk: 'read',
        input: { type: 'object' },
        async run(context) {
          return (await context.http.request({ url: '/me' })).data
        },
      }),
    ],
    types: [
      { name: 'item', title: 'Item', shared: 'work-item' },
      { name: 'note', title: 'Note' },
    ],
    webhooks: {
      async verify(request, context) {
        const secret = await context.secret('webhookSecret')
        const given = Buffer.from(request.headers['x-hub-signature-256'] ?? '')
        const wanted = Buffer.from(signature(request.rawBody, secret))
        if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
          throw new BiscuitError('WEBHOOK_SIGNATURE', 'The signature does not match.')
        }
      },
      deliveryId: request => request.headers['x-widgets-delivery'],
      account: request => (JSON.parse(request.rawBody) as { account?: string }).account,
      async changes(request) {
        const body = JSON.parse(request.rawBody) as { action: string; item: Item }
        if (body.action === 'deleted') {
          return [{ op: 'delete', ref: { connector: 'widgets', type: 'item', id: body.item.id } }]
        }
        return [{ op: 'upsert', record: toRecord(body.item) }]
      },
    },
    sync: [
      {
        name: 'items',
        types: ['item'],
        async pull(context, cursor) {
          const response = await context.http.request<{
            items: Item[]
            next_cursor: string | null
          }>({ url: '/items', query: { cursor, limit: 2 } })
          const next = response.data.next_cursor
          return {
            changes: response.data.items.map(item => ({ op: 'upsert', record: toRecord(item) })),
            ...(next === null ? {} : { cursor: next }),
            done: next === null,
          }
        },
        async fetch(context, ref) {
          try {
            const response = await context.http.request<Item>({ url: `/items/${ref.id}` })
            return toRecord(response.data)
          } catch (error) {
            if (error instanceof BiscuitError && error.status === 404) return undefined
            throw error
          }
        },
      },
    ],
    references: [
      {
        pattern: /https:\/\/widgets\.test\/items\/(\d+)/g,
        resolve: match => ({ connector: 'widgets', type: 'item', id: String(match[1]) }),
      },
      {
        pattern: /\bWID-(\d+)\b/g,
        resolve: match => ({ connector: 'widgets', type: 'item', id: String(match[1]) }),
      },
    ],
    skipped: { exportItems: 'The export needs a paid plan and returns a binary file.' },
  }
  patch(parts)
  return {
    id: 'widgets',
    name: 'Widgets',
    baseUrl: BASE,
    auth: parts.auth,
    actions: parts.actions,
    types: parts.types,
    ...(parts.webhooks ? { webhooks: parts.webhooks } : {}),
    sync: parts.sync,
    references: parts.references,
    skipped: parts.skipped,
  }
}

/** The routes of the fake Widgets service. */
export function routes(service: FakeService): void {
  service
    .on('GET', '/me', { account: 'acct-1', name: 'Acme Widgets' })
    .on('GET', '/items', cursorPages(ITEMS))
    .on('GET', '/items/{id}', request => {
      const item = ITEMS.find(candidate => candidate.id === request.params.id)
      return item ?? reply({ message: 'Not found' }, { status: 404 })
    })
    .on('POST', '/items', request =>
      reply({ ...ITEMS[0], id: '6', ...(request.body as object) }, { status: 201 }),
    )
    .on('DELETE', '/items/{id}', () => reply(undefined, { status: 204 }))
    .on('POST', '/items/search', { items: ITEMS.slice(0, 1) })
    .graphql('item', call => {
      const item = ITEMS.find(candidate => candidate.id === call.variables.id)
      return item ? { id: item.id, title: item.title } : null
    })
}

export const event = (action: string, item: Item, delivery: string) => ({
  name: `item.${action}`,
  headers: { 'X-Widgets-Delivery': delivery },
  body: { action, account: item.account, item },
})

/** The options that the good connector passes the whole suite with. */
export function options(over: Partial<ConformanceOptions> = {}): ConformanceOptions {
  return {
    routes,
    secrets: { webhookSecret: WEBHOOK_SECRET },
    readExceptions: ['widgets.items.search'],
    schemaOperations: [
      'listItems',
      'getItem',
      'createItem',
      'deleteItem',
      'searchItems',
      'exportItems',
    ],
    actionSamples: {
      'widgets.items.list': {},
      'widgets.items.get': { id: '1' },
      'widgets.items.create': { title: 'New' },
      'widgets.graph.item': { id: '2' },
      'widgets.account.describe': {},
    },
    webhook: { scheme: 'github', secret: WEBHOOK_SECRET, minChanges: 1 },
    webhookFixtures: [
      event('updated', ITEMS[0] as Item, 'd-1'),
      event('deleted', ITEMS[1] as Item, 'd-2'),
    ],
    referenceSamples: [
      {
        text: 'See https://widgets.test/items/42 please',
        ref: { connector: 'widgets', type: 'item', id: '42' },
      },
      { text: 'Fixes WID-7.', ref: { connector: 'widgets', type: 'item', id: '7' } },
      { text: 'https://widgets.test/users/42', ref: null },
    ],
    ...over,
  }
}

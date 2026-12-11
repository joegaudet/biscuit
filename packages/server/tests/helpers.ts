// The test rig: a Biscuit with a memory store and the fake connector, and a `call` that checks
// each response for the fake secrets and against the OpenAPI document.
import { Validator } from '@cfworker/json-schema'
import {
  createBiscuit,
  memoryStore,
  type Biscuit,
  type BiscuitOptions,
  type Caller,
  type Connection,
  type Policy,
  type Store,
} from '@biscuit-ts/core'
import { expect } from 'vitest'
import {
  createHandler,
  matchRoute,
  openApiDocument,
  type BiscuitHandler,
  type HandlerOptions,
} from '../src/index.js'
import { acme, BASE, chat, fakeFetch, json, WEBHOOK_SECRET, type FakeHandler } from './fake.js'

export const ACCESS_TOKEN = 'acme-access-token-SECRET-1'
export const REFRESH_TOKEN = 'acme-refresh-token-SECRET-2'
export const PASTED_TOKEN = 'pasted-bot-token-SECRET-3'
export const EXTRA_SECRET = 'pasted-extra-SECRET-4'
export const CLIENT_SECRET = 'client-secret-XYZ'
export const STATE_SECRET = 'state-secret-0123456789-SECRET-5'
export const SESSION_SECRET = 'session-secret-0123456789-SECRET-6'
export const APP_KEY = 'app-key-SECRET-7'

/** Each fake secret of the suite. No response and no log can hold one. */
export const SECRETS = [
  ACCESS_TOKEN,
  REFRESH_TOKEN,
  PASTED_TOKEN,
  EXTRA_SECRET,
  CLIENT_SECRET,
  STATE_SECRET,
  SESSION_SECRET,
  APP_KEY,
  WEBHOOK_SECRET,
  'inst-token-',
]

const SECRET_VALUES: Record<string, string> = {
  'acme.clientId': 'client-id-1',
  'acme.clientSecret': CLIENT_SECRET,
  'acme.webhookSecret': WEBHOOK_SECRET,
  'acme.appKey': APP_KEY,
}

export const PUBLIC_URL = 'http://app.test'
export const API = `${PUBLIC_URL}/biscuit`

export const alice: Caller = { tenant: 'org-a', userId: 'alice' }
export const adminA: Caller = { tenant: 'org-a', userId: 'admin', claims: { role: 'admin' } }
export const bob: Caller = { tenant: 'org-b', userId: 'bob' }

/** The test auth: `x-test-caller: <tenant>:<user>[:admin]`. */
export function callerHeader(caller: Caller): Record<string, string> {
  const role = caller.claims?.role === 'admin' ? ':admin' : ''
  return { 'x-test-caller': `${caller.tenant}:${caller.userId ?? ''}${role}` }
}

export function authenticate(request: Request): Caller | null {
  const header = request.headers.get('x-test-caller')
  if (header === null) return null
  const [tenant = '', userId = '', role] = header.split(':')
  return {
    tenant,
    ...(userId === '' ? {} : { userId }),
    ...(role === 'admin' ? { claims: { role: 'admin' } } : {}),
  }
}

export const isAdmin = (caller: Caller): boolean => caller.claims?.role === 'admin'

export const policy: Policy = {
  approveWrite({ action }) {
    if (action.risk === 'write') return { decision: 'run' }
    if (action.risk === 'public') return { decision: 'ask', reason: 'Other people see it.' }
    return { decision: 'refuse', reason: 'No deletes.' }
  },
  filterQuery: (_query, caller) => (caller.claims?.blocked === true ? 'refuse' : {}),
}

/** The fake service. A test can put its own handler first. */
export function upstream(first?: FakeHandler): FakeHandler {
  return async call => {
    const own = await first?.(call)
    if (own) return own
    const { pathname, hostname } = call.url
    if (hostname === 'acme.test' && pathname === '/oauth/token') {
      return json({
        access_token: ACCESS_TOKEN,
        refresh_token: REFRESH_TOKEN,
        token_type: 'bearer',
        expires_in: 3600,
        account: 'octo',
      })
    }
    if (pathname === '/v1/whoami') {
      return call.headers.get('authorization') === `Bearer ${PASTED_TOKEN}`
        ? json({ team: 'team-1' })
        : json({ message: 'bad token' }, { status: 401 })
    }
    if (call.method === 'GET' && pathname.startsWith('/v1/issues/')) {
      const id = pathname.split('/').pop() as string
      return json({ id, title: `Issue ${id}` })
    }
    if (call.method === 'POST' && /^\/v1\/repos\/[^/]+\/issues$/.test(pathname)) {
      return json({ id: '77', title: (call.body as { title: string }).title }, { status: 201 })
    }
    if (call.method === 'POST' && pathname === '/v1/messages') return json({ ok: true, ts: '1.2' })
    return undefined
  }
}

export interface Rig {
  readonly biscuit: Biscuit
  readonly store: Store
  readonly handler: BiscuitHandler
  readonly calls: ReturnType<typeof fakeFetch>['calls']
  readonly errors: unknown[]
  /** Makes a handler over the same Biscuit with other options. */
  handlerWith(options: Partial<HandlerOptions>): BiscuitHandler
  /** Stores a connection with the fake tokens, with no HTTP. */
  connect(caller: Caller, kind?: 'user' | 'install', account?: string): Promise<Connection>
}

export function rig(
  options: Partial<HandlerOptions> = {},
  biscuitOptions: Partial<BiscuitOptions> & { upstream?: FakeHandler } = {},
): Rig {
  const { upstream: first, ...rest } = biscuitOptions
  const store = memoryStore()
  const { fetch, calls } = fakeFetch(upstream(first))
  const biscuit = createBiscuit({
    connectors: [acme(), chat()],
    store,
    secrets: async (connector, name) => SECRET_VALUES[`${connector}.${name}`],
    policy,
    stateSecret: STATE_SECRET,
    fetch,
    ...rest,
  })
  const errors: unknown[] = []
  const base: HandlerOptions = {
    publicUrl: PUBLIC_URL,
    authenticate,
    sessionSecret: SESSION_SECRET,
    onError: error => errors.push(error),
  }
  const handlerWith = (extra: Partial<HandlerOptions>): BiscuitHandler =>
    createHandler(biscuit, { ...base, ...options, ...extra })
  return {
    biscuit,
    store,
    handler: handlerWith({}),
    calls,
    errors,
    handlerWith,
    connect: (caller, kind = 'user', account = kind === 'user' ? 'octo' : 'team-1') =>
      store.createConnection(
        {
          id: `conn-${caller.tenant}-${kind}-${account}`,
          tenant: caller.tenant,
          connector: 'acme',
          kind,
          ...(kind === 'user' ? { userId: caller.userId as string } : {}),
          account,
          status: 'live',
          scopes: ['read', 'write'],
          meta: { authIndex: kind === 'user' ? 0 : 1 },
        },
        { accessToken: ACCESS_TOKEN, refreshToken: REFRESH_TOKEN },
      ),
  }
}

// ── The checks on each response ──

/** How many responses the checks saw in this test file. */
export const scanned = { count: 0 }

export function findSecret(text: string): string | undefined {
  return SECRETS.find(secret => text.includes(secret))
}

const document = openApiDocument() as {
  components: { schemas: Record<string, unknown> }
}

function deref(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(deref)
  if (schema === null || typeof schema !== 'object') return schema
  const node = schema as Record<string, unknown>
  if (typeof node.$ref === 'string') {
    const name = node.$ref.replace('#/components/schemas/', '')
    const target = document.components.schemas[name]
    if (target === undefined) throw new Error(`No schema ${name}`)
    return deref(target)
  }
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, deref(value)]))
}

function assertMatches(schema: unknown, value: unknown, label: string): void {
  const result = new Validator(deref(schema) as object, '2020-12', false).validate(value)
  if (!result.valid) {
    throw new Error(
      `${label}: the response does not match the OpenAPI schema: ${JSON.stringify(result.errors.slice(0, 3))}`,
    )
  }
}

export interface Checked {
  readonly status: number
  readonly headers: Headers
  readonly text: string
  /** The parsed JSON body, or `undefined`. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read loose JSON.
  readonly body: any
}

/**
 * Reads a response and checks it: no fake secret in the body or the headers, and the body
 * matches the schema of its route in the route table.
 */
export async function check(method: string, url: string, response: Response): Promise<Checked> {
  const text = await response.text()
  scanned.count += 1
  const headerText = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n')
  const leaked = findSecret(`${text}\n${headerText}`)
  if (leaked !== undefined) {
    throw new Error(`${method} ${url} → ${response.status}: the response holds a secret.`)
  }
  const type = response.headers.get('content-type') ?? ''
  const body: unknown = type.includes('json') && text !== '' ? JSON.parse(text) : undefined
  if (type.includes('application/problem+json')) {
    assertMatches({ $ref: '#/components/schemas/Problem' }, body, `${method} ${url}`)
    expect((body as { status: number }).status).toBe(response.status)
  } else if (response.status < 400) {
    const path = new URL(url).pathname
    const relative = path.includes('/biscuit') ? path.slice(path.indexOf('/biscuit') + 8) : path
    const match = matchRoute(method, relative || '/')
    if (match.kind === 'match') {
      const spec = (match.route.responses as Record<number, { schema?: unknown }>)[response.status]
      if (!spec) throw new Error(`${method} ${url}: status ${response.status} is not in the table.`)
      if (spec.schema !== undefined && body !== undefined) {
        assertMatches(spec.schema, body, `${method} ${url}`)
      }
    }
  }
  return { status: response.status, headers: response.headers, text, body }
}

export interface CallOptions {
  readonly as?: Caller
  readonly body?: unknown
  /** The exact body text. */
  readonly raw?: string
  readonly headers?: Record<string, string>
}

/** Calls the handler directly, as a function host does. */
export async function call(
  handler: BiscuitHandler,
  method: string,
  path: string,
  options: CallOptions = {},
): Promise<Checked> {
  const url = path.startsWith('http') ? path : `${API}${path}`
  const request = new Request(url, requestInit(method, options))
  return check(method, url, await handler(request))
}

export function requestInit(method: string, options: CallOptions = {}): RequestInit {
  const headers: Record<string, string> = {
    ...(options.as ? callerHeader(options.as) : {}),
    ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
    ...options.headers,
  }
  const body =
    options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body))
  return { method, headers, ...(body === undefined ? {} : { body }), redirect: 'manual' }
}

/** The `name=value` part of each `Set-Cookie`, for a `Cookie` header. */
export function cookieOf(headers: Headers): string {
  return headers
    .getSetCookie()
    .map(cookie => cookie.split(';')[0] as string)
    .join('; ')
}

export { BASE }

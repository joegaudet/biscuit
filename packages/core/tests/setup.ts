import {
  createBiscuit,
  memoryStore,
  type Biscuit,
  type BiscuitOptions,
  type Caller,
  type Connection,
  type Credentials,
  type Store,
} from '../src/index.js'
import { acme, chat, fakeFetch, json, secrets, type FakeCall, type FakeHandler } from './fake.js'

export const STATE_SECRET = 'state-secret-0123456789abcdef'
export const alice: Caller = { tenant: 't1', userId: 'alice' }
export const bob: Caller = { tenant: 't1', userId: 'bob' }
export const mallory: Caller = { tenant: 't2', userId: 'mallory' }

export const defaultHandler: FakeHandler = call => {
  const { pathname } = call.url
  if (pathname === '/v1/whoami') {
    return call.headers.get('authorization') === 'Bearer bot-token-1'
      ? json({ team: 'team-1' })
      : json({ message: 'bad token' }, { status: 401 })
  }
  const issue = /^\/v1\/issues\/(\w+)$/.exec(pathname)
  if (issue && call.method === 'GET') {
    return issue[1] === 'gone'
      ? json({ message: 'not found' }, { status: 404 })
      : json({ id: issue[1], title: `Fetched ${issue[1]}` })
  }
  if (issue && call.method === 'DELETE') return new Response(null, { status: 204 })
  if (/^\/v1\/repos\/[^/]+\/issues$/.test(pathname) && call.method === 'POST') {
    return json({ id: '101', ...(call.body as object) }, { status: 201 })
  }
  if (pathname === '/v1/messages') return json({ ok: true, ts: '1.2' })
  return undefined
}

export interface Harness {
  biscuit: Biscuit
  store: Store
  calls: FakeCall[]
  clock: { time: number }
}

export function setup(options: Partial<BiscuitOptions> & { handler?: FakeHandler } = {}): Harness {
  const clock = { time: Date.parse('2026-12-11T00:00:00.000Z') }
  const now = (): Date => new Date(clock.time)
  const store = options.store ?? memoryStore({ now })
  const { fetch, calls } = fakeFetch(options.handler ?? defaultHandler)
  const { handler: _handler, ...rest } = options
  const biscuit = createBiscuit({
    connectors: [acme(), chat()],
    store,
    secrets,
    fetch,
    stateSecret: STATE_SECRET,
    now,
    settings: { acme: { region: 'eu' } },
    ...rest,
  })
  return { biscuit, store, calls, clock }
}

let counter = 0

export function connect(
  store: Store,
  overrides: Partial<Omit<Connection, 'createdAt' | 'updatedAt'>> = {},
  credentials: Credentials = { accessToken: 'token-secret-abc123' },
): Promise<Connection> {
  counter += 1
  return store.createConnection(
    {
      id: `conn-${counter}`,
      tenant: 't1',
      connector: 'acme',
      kind: 'install',
      account: 'team-1',
      status: 'live',
      scopes: [],
      meta: {},
      ...overrides,
    },
    credentials,
  )
}

/** Runs a promise and returns the error it throws. */
export async function errorOf(promise: Promise<unknown>): Promise<Error & Record<string, unknown>> {
  try {
    await promise
  } catch (error) {
    return error as Error & Record<string, unknown>
  }
  throw new Error('Expected a rejection.')
}

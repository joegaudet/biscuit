// The in-page API of the Ember page. It is the backend of the demo (lib/fake/backend.ts), with
// two additions that are HAND-MADE and labelled on the page:
//
// 1. Three sync state rows, as the worker writes them. No worker runs in the page.
// 2. A fixed answer for `POST /connections/:connector/start`. The real route signs an OAuth
//    `state` with Node `crypto`, which a browser does not have.
import { API_URL, createBackend } from './backend'
import type { Backend } from './backend'

export { API_URL }

/** The address that the fake `start` route answers. Nothing listens there. */
export const FAKE_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize?client_id=fake-client'

export async function createEmberBackend(): Promise<Backend> {
  const backend = await createBackend()
  const { store } = backend.biscuit
  const connectionId = backend.connections.github.id
  const minutes = (count: number): string => new Date(Date.now() + count * 60_000).toISOString()

  await store.setSyncState({
    connectionId,
    resource: 'repos',
    phase: 'poll',
    records: 14,
    lastRunAt: minutes(-12),
    nextRunAt: minutes(48),
  })
  await store.setSyncState({
    connectionId,
    resource: 'issues',
    phase: 'backfill',
    records: 120,
    lastRunAt: minutes(-1),
    nextRunAt: minutes(0),
  })
  await store.setSyncState({
    connectionId,
    resource: 'comments',
    phase: 'backfill',
    records: 31,
    lastRunAt: minutes(-2),
    nextRunAt: minutes(9),
    error: `rate-limited until ${minutes(9)}`,
  })

  const fetchWithStart: typeof fetch = (input, init) => {
    const request = new Request(input, init)
    if (
      request.method === 'POST' &&
      /\/connections\/[^/]+\/start$/.test(new URL(request.url).pathname)
    ) {
      return Promise.resolve(Response.json({ url: FAKE_AUTHORIZE_URL }))
    }
    return backend.fetch(request)
  }

  return { ...backend, fetch: fetchWithStart }
}

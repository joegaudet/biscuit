// This test RUNS the single-box recipe: the node adapter and the worker, on PGlite in memory.
// The service is fake (`fakeService`) and its payloads are hand-made.
import { randomBytes } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@biscuit-ts/server/client'
import { pgliteDb } from '@biscuit-ts/store'
import { cursorPages, fakeService, fixture } from '@biscuit-ts/test-support'
import { afterAll, expect, test } from 'vitest'
import { acme } from '../connector/acme.ts'
import { startBox } from '../hosting/single-box/box.ts'

const handMade = { kind: 'hand-made' } as const
const issues = ['1', '2', '3'].map(id => ({
  id,
  title: `Issue ${id}`,
  body: 'The webhook does not retry.',
  state: 'open',
  updated_at: '2026-12-11T10:00:00Z',
}))
const service = fakeService({ baseUrl: 'https://api.acme.test/v1' })
  .on('GET', '/me', fixture({ workspace: 'w-1', name: 'Acme Inc' }, handMade))
  .on('GET', '/issues', cursorPages(issues))

const caller = { tenant: 'org-1', userId: 'user-1' }
const box = await startBox({
  db: pgliteDb(new PGlite()),
  encryptionKey: randomBytes(32).toString('base64'), // a new key for each run
  connectors: [acme],
  secrets: async () => undefined, // the acme token auth reads no secret
  policy: {
    approveWrite: () => ({ decision: 'refuse', reason: 'This test runs no write.' }),
    filterQuery: () => ({}),
  },
  publicUrl: 'http://127.0.0.1',
  authenticate: () => caller,
  canManageConnections: () => true,
  port: 0,
  fetch: service.fetch,
})
afterAll(() => box.stop())

test('the web process answers over HTTP and the worker fills the mirror', async () => {
  const client = createClient({ baseUrl: box.url })

  const connection = await client.connections.createWithToken('acme', { token: 'fake-token' })
  expect(connection.account).toBe('w-1')

  const summary = await box.worker.runOnce()
  expect(summary.errors).toBe(0)

  const page = await client.query({ connectors: ['acme'], type: 'issue' })
  expect(page.records.map(record => record.title).sort()).toEqual(['Issue 1', 'Issue 2', 'Issue 3'])
})

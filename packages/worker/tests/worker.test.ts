import { randomBytes } from 'node:crypto'
import { BiscuitError } from '@biscuit-ts/core'
import type { Lease, SyncState } from '@biscuit-ts/core'
import { pgliteDb, postgresStore } from '@biscuit-ts/store'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createWorker,
  deliveryLease,
  initialStatus,
  STORE_LEASE_PREFIX,
  storeLease,
} from '../src/index.js'
import type { LeaseProvider, WorkerEvents } from '../src/index.js'
import { createHarness, START, tick, TOKEN } from './harness.js'
import type { Harness } from './harness.js'

const iso = (ms: number): string => new Date(ms).toISOString()

let h: Harness
beforeEach(() => {
  h = createHarness()
})

async function states(id: string): Promise<Record<string, SyncState>> {
  return Object.fromEntries(
    (await h.store.listSyncStates(id)).map(state => [state.resource, state]),
  )
}

describe('backfill', () => {
  it('reads each page of each resource and stores the cursor after each page', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 45)
    h.seed('account-c1', 'comments', 7)
    const writes: SyncState[] = []
    const set = h.store.setSyncState.bind(h.store)
    h.store.setSyncState = async state => {
      writes.push(state)
      await set(state)
    }
    const pages: WorkerEvents['page'][] = []
    const changes: WorkerEvents['status-change'][] = []
    const worker = h.worker()
    worker.on('page', page => pages.push(page))
    worker.on('status-change', change => changes.push(change))

    const summary = await worker.runOnce()

    expect(summary).toMatchObject({ passes: 1, pages: 6, changes: 52, errors: 0, due: 0 })
    expect(await h.ids()).toHaveLength(52)
    // One cursor write for each page: 5 pages of issues, 1 of comments.
    expect(writes.filter(state => state.resource === 'issues').map(state => state.cursor)).toEqual([
      '10',
      '20',
      '30',
      '40',
      'since:45',
    ])
    expect(
      h.service.pulls.filter(pull => pull.resource === 'issues').map(pull => pull.cursor),
    ).toEqual([undefined, '10', '20', '30', '40'])
    const after = await states('c1')
    expect(after.issues).toMatchObject({ phase: 'poll', records: 45, cursor: 'since:45' })
    expect(after.comments).toMatchObject({ phase: 'poll', records: 7, cursor: '7' })
    expect(after.issues?.error).toBeUndefined()
    expect(pages).toHaveLength(6)
    expect(pages.at(-1)).toMatchObject({ done: true, phase: 'backfill' })
    // The stored status went backfill → live, through the machine.
    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('live')
    expect(changes).toEqual([
      {
        connectionId: 'c1',
        tenant: 't1',
        from: 'backfill',
        to: 'live',
        event: 'backfillDone',
        written: true,
      },
    ])
  })

  it('goes on from the stored cursor after a crash', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 95)
    // The first process reads 3 pages, then dies.
    const first = h.worker({ slicePages: 3 })
    await first.runOnce({ connectionIds: ['c1'] })
    expect((await states('c1')).issues).toMatchObject({ phase: 'backfill', cursor: '30' })

    h.service.pulls.length = 0
    const second = createWorker(h.biscuitAgain(), { tenants: ['t1'], now: h.now, sleep: h.sleep })
    await second.runOnce({ budgetMs: 60_000 })

    const cursors = h.service.pulls.filter(pull => pull.resource === 'issues').map(p => p.cursor)
    expect(cursors[0]).toBe('30')
    expect(cursors).not.toContain(undefined)
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 95 })
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toHaveLength(95)
  })

  it('reads one page again when the process dies between the apply and the cursor write', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    const set = h.store.setSyncState.bind(h.store)
    let writes = 0
    h.store.setSyncState = async state => {
      writes += 1
      if (writes === 2) throw new Error('the process died')
      await set(state)
    }
    await h.worker().runOnce({ connectionIds: ['c1'] })
    expect((await states('c1')).issues?.cursor).toBe('10')

    h.store.setSyncState = set
    await h.worker().runOnce({ budgetMs: 60_000 })
    const cursors = h.service.pulls.filter(pull => pull.resource === 'issues').map(p => p.cursor)
    expect(cursors).toEqual([undefined, '10', '10', '20'])
    // The page that ran twice wrote each record once.
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toHaveLength(30)
  })

  it('does not sync a connection that is connecting, removed or in needs-reauth', async () => {
    await h.connect('c1', { status: 'connecting' })
    await h.connect('c2', { status: 'needs-reauth' })
    await h.connect('c3', { status: 'removed' })
    const summary = await h.worker().runOnce()
    expect(summary.runs).toBe(0)
    expect(h.service.pulls).toEqual([])
  })

  it('moves a live connection to backfill when a resource has no history yet', async () => {
    await h.connect('c1', { status: 'live' })
    h.seed('account-c1', 'issues', 30)
    const seen: string[] = []
    const worker = h.worker({ slicePages: 1 })
    worker.on('status-change', change => seen.push(`${change.from}>${change.to}`))
    await worker.runOnce()
    expect(seen).toEqual(['live>backfill'])
    await worker.runOnce({ budgetMs: 60_000 })
    expect(seen).toEqual(['live>backfill', 'backfill>live'])
  })

  it('sets a connection with nothing to sync to live', async () => {
    await h.connect('c1', { connector: 'plain', status: 'backfill' })
    await h.worker().runOnce()
    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('live')
  })

  it('turns a page with no cursor and done: false into an error, not a loop', async () => {
    await h.connect('c1')
    const connector = h.biscuit.connectors.get('acme')
    const issues = connector?.sync?.[0]
    if (!issues) throw new Error('no resource')
    ;(issues as { pull: unknown }).pull = async () => ({ changes: [], done: false })
    const summary = await h.worker().runOnce({ budgetMs: 1000 })
    expect(summary.errors).toBe(1)
    expect((await states('c1')).issues?.error).toMatch(/no cursor/)
  })
})

describe('polling', () => {
  beforeEach(async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 12)
    h.seed('account-c1', 'comments', 3)
    await h.worker().runOnce({ budgetMs: 60_000 })
    h.service.pulls.length = 0
  })

  it('schedules the next poll after pollSeconds, 300 by default', async () => {
    const after = await states('c1')
    expect(after.issues?.nextRunAt).toBe(iso(START + 300_000))
    expect(after.comments?.nextRunAt).toBe(iso(START + 60_000))
    const worker = h.worker()

    h.clock.time = START + 59_999
    const early = await worker.runOnce()
    expect(early).toMatchObject({ runs: 0, pages: 0, nextRunAt: iso(START + 60_000) })
    expect(h.service.pulls).toEqual([])

    h.clock.time = START + 60_000
    await worker.runOnce()
    expect(h.service.pulls.map(pull => pull.resource)).toEqual(['comments'])

    h.clock.time = START + 299_999
    await worker.runOnce()
    h.clock.time = START + 300_000
    await worker.runOnce()
    // `comments` ran at 299999, so it is not due again. `issues` is due at 300000 exactly.
    expect(h.service.pulls.map(pull => pull.resource)).toEqual(['comments', 'comments', 'issues'])
  })

  it('starts a poll from nextPoll, or from the last cursor with no nextPoll', async () => {
    h.seed('account-c1', 'issues', 2)
    h.seed('account-c1', 'comments', 1)
    h.clock.time = START + 300_000
    await h.worker().runOnce()
    const cursorOf = (name: string): string | undefined =>
      h.service.pulls.find(pull => pull.resource === name)?.cursor
    expect(cursorOf('issues')).toBe('since:12')
    expect(cursorOf('comments')).toBe('3')
    const after = await states('c1')
    expect(after.issues).toMatchObject({ phase: 'poll', cursor: 'since:14', records: 14 })
    expect(after.comments).toMatchObject({ phase: 'poll', cursor: '4', records: 4 })
    expect(await h.ids()).toHaveLength(18)
  })

  it('honors the defaultPollSeconds option', async () => {
    h.clock.time = START + 300_000
    await h.worker({ defaultPollSeconds: 30 }).runOnce()
    expect((await states('c1')).issues?.nextRunAt).toBe(iso(START + 330_000))
  })
})

describe('rate limits', () => {
  it('waits for the reset of a RATE_LIMITED error and shows the wait', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    const reset = iso(START + 120_000)
    let limited = true
    h.service.onPull = (_context, name, cursor) => {
      if (limited && name === 'issues' && cursor === '10') {
        throw new BiscuitError('RATE_LIMITED', 'GET /issues returned 429.', {
          status: 429,
          details: { rateLimit: { remaining: 0, resetAt: reset } },
        })
      }
    }
    const waits: WorkerEvents['rate-limit'][] = []
    const worker = h.worker()
    worker.on('rate-limit', wait => waits.push(wait))

    const summary = await worker.runOnce({ budgetMs: 60_000 })
    expect(summary).toMatchObject({ rateLimited: 1, errors: 0, nextRunAt: reset })
    expect((await states('c1')).issues).toMatchObject({ cursor: '10', nextRunAt: reset })
    expect(waits).toEqual([
      expect.objectContaining({ resource: 'issues', until: reset, waitMs: 120_000 }),
    ])

    h.clock.time = START + 20_000
    const status = await worker.status('c1')
    const issues = status.resources.find(item => item.resource === 'issues')
    expect(issues).toMatchObject({
      activity: 'rate-limited',
      rateLimitedUntil: reset,
      rateLimitWaitMs: 100_000,
      failures: 0,
    })
    expect(issues?.error).toBeUndefined()
    // A rate limit is not a failure: the connection is not degraded.
    expect(status.status).toBe('backfill')

    // No pull of this connection before the reset, however often the worker runs.
    const before = h.service.pulls.length
    for (let run = 0; run < 5; run += 1) {
      h.clock.time += 15_000
      await worker.runOnce()
    }
    expect(h.clock.time).toBeLessThan(START + 120_000)
    expect(h.service.pulls.length).toBe(before)

    limited = false
    h.clock.time = START + 120_000
    await worker.runOnce({ budgetMs: 60_000 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 30 })
    expect((await states('c1')).issues?.error).toBeUndefined()
  })

  it('uses a fallback wait for a RATE_LIMITED error with no reset time', async () => {
    await h.connect('c1')
    h.service.onPull = () => {
      throw new BiscuitError('RATE_LIMITED', 'Slow down.')
    }
    await h.worker({ rateLimitFallbackMs: 45_000, perConnection: 2 }).runOnce()
    expect((await states('c1')).issues?.nextRunAt).toBe(iso(START + 45_000))
  })

  it('waits when the HTTP client reports a used-up limit on a good response', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    const reset = iso(START + 90_000)
    h.service.rateLimit = response =>
      response.headers.get('x-remaining') === '0' ? { remaining: 0, resetAt: reset } : undefined
    h.fetch = async () =>
      new Response('{}', { headers: { 'content-type': 'application/json', 'x-remaining': '0' } })
    h.service.onPull = async (context, name) => {
      if (name === 'issues') await context.http.request({ url: '/issues' })
    }
    const worker = h.worker()
    await worker.runOnce({ budgetMs: 60_000 })
    // The page that came with the response is stored. Then the worker waits.
    const after = await states('c1')
    expect(after.issues).toMatchObject({ cursor: '10', records: 10, nextRunAt: reset })
    expect(h.service.pulls.filter(pull => pull.resource === 'issues')).toHaveLength(1)
    const status = await worker.status('c1')
    expect(status.resources[0]).toMatchObject({ activity: 'rate-limited', rateLimitedUntil: reset })
  })

  it('holds each resource of the connection while one waits for the limit', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'comments', 30)
    h.service.onPull = (_context, name) => {
      if (name === 'issues') {
        throw new BiscuitError('RATE_LIMITED', 'Slow down.', {
          details: { rateLimit: { resetAt: iso(START + 30_000) } },
        })
      }
    }
    const worker = h.worker()
    const summary = await worker.runOnce({ budgetMs: 10_000 })
    expect(h.service.pulls.map(pull => pull.resource)).toEqual(['issues'])
    expect(summary).toMatchObject({ due: 0, nextRunAt: iso(START + 30_000) })
  })
})

describe('failures', () => {
  it('backs off with a cap, stores the error, degrades and recovers', async () => {
    await h.connect('c1', { status: 'live' })
    h.seed('account-c1', 'issues', 5)
    h.seed('account-c1', 'comments', 5)
    const worker = h.worker({ backoff: { baseMs: 5000, maxMs: 30_000 }, degradedAfter: 3 })
    await worker.runOnce({ budgetMs: 1000 })
    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('live')

    let broken = true
    h.service.onPull = (_context, name) => {
      if (broken && name === 'issues') throw new Error(`boom with ${TOKEN} inside`)
    }
    const errors: WorkerEvents['error'][] = []
    const changes: string[] = []
    worker.on('error', error => errors.push(error))
    worker.on('status-change', change => changes.push(`${change.from}>${change.to}`))

    const waits: number[] = []
    h.clock.time = START + 300_000
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const pullsBefore = h.service.pulls.filter(pull => pull.resource === 'issues').length
      await worker.runOnce()
      const state = (await states('c1')).issues
      expect(h.service.pulls.filter(pull => pull.resource === 'issues')).toHaveLength(
        pullsBefore + 1,
      )
      const next = Date.parse(state?.nextRunAt ?? '')
      waits.push(next - h.clock.time)
      // One millisecond before the retry time: no pull.
      h.clock.time = next - 1
      await worker.runOnce()
      expect(h.service.pulls.filter(pull => pull.resource === 'issues')).toHaveLength(
        pullsBefore + 1,
      )
      const status = (await h.store.getConnection('t1', 'c1'))?.status
      expect(status).toBe(attempt >= 3 ? 'degraded' : 'live')
      h.clock.time = next
    }
    expect(waits).toEqual([5000, 10_000, 20_000, 30_000, 30_000])
    expect(changes).toEqual(['live>degraded'])

    const state = (await states('c1')).issues
    expect(state?.error).toBe('failed 5 times: boom with [redacted] inside')
    expect(JSON.stringify(errors)).not.toContain(TOKEN)
    expect(errors.at(-1)).toMatchObject({ failures: 5, code: 'ERROR', resource: 'issues' })
    const shown = await worker.status('c1')
    expect(shown.resources[0]).toMatchObject({
      activity: 'failing',
      failures: 5,
      error: 'boom with [redacted] inside',
    })
    expect(JSON.stringify(shown)).not.toContain(TOKEN)
    // The other resource of the connection kept its polls.
    expect(shown.resources[1]).toMatchObject({ activity: 'polling', failures: 0 })

    broken = false
    await worker.runOnce()
    expect((await states('c1')).issues?.error).toBeUndefined()
    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('live')
    expect(changes).toEqual(['live>degraded', 'degraded>live'])
  })

  it('degrades during a backfill and comes back to backfill', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    let broken = true
    h.service.onPull = (_context, name, cursor) => {
      if (broken && name === 'issues' && cursor === '10') {
        throw new BiscuitError('UPSTREAM', 'GET /issues returned 500.', { status: 500 })
      }
    }
    const changes: string[] = []
    const worker = h.worker({ degradedAfter: 2, backoff: { baseMs: 1000 }, slicePages: 1 })
    worker.on('status-change', change => changes.push(`${change.from}>${change.to}`))
    await worker.runOnce({ budgetMs: 10_000 })
    h.clock.time += 1000
    await worker.runOnce()
    expect(changes).toEqual(['backfill>degraded'])
    expect((await states('c1')).issues).toMatchObject({
      cursor: '10',
      error: 'failed 2 times: GET /issues returned 500.',
    })
    broken = false
    h.clock.time += 2000
    await worker.runOnce()
    expect(changes).toEqual(['backfill>degraded', 'degraded>backfill'])
    await worker.runOnce({ budgetMs: 10_000 })
    expect(changes).toEqual(['backfill>degraded', 'degraded>backfill', 'backfill>live'])
  })

  it('moves the connection to needs-reauth and stops its resources', async () => {
    await h.connect('c1')
    await h.connect('c2')
    h.seed('account-c1', 'issues', 30)
    h.seed('account-c1', 'comments', 30)
    h.seed('account-c2', 'issues', 5)
    h.service.onPull = (context, name, cursor) => {
      if (context.connection.id === 'c1' && name === 'issues' && cursor === '10') {
        throw new BiscuitError('NEEDS_REAUTH', 'GET /issues returned 401.', { status: 401 })
      }
    }
    const changes: WorkerEvents['status-change'][] = []
    const worker = h.worker()
    worker.on('status-change', change => changes.push(change))
    await worker.runOnce({ budgetMs: 60_000 })

    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('needs-reauth')
    expect(changes).toContainEqual(
      expect.objectContaining({ connectionId: 'c1', to: 'needs-reauth', event: 'expire' }),
    )
    // `comments` of c1 never ran: the connection stopped first. c2 is not touched by it.
    expect(h.service.pulls.filter(p => p.connectionId === 'c1').map(p => p.resource)).toEqual([
      'issues',
      'issues',
    ])
    expect((await h.store.getConnection('t1', 'c2'))?.status).toBe('live')

    const before = h.service.pulls.length
    h.clock.time += 3_600_000
    await worker.runOnce()
    expect(h.service.pulls.filter(p => p.connectionId === 'c1')).toHaveLength(2)
    expect(h.service.pulls.length).toBeGreaterThan(before)
    const status = await worker.status('c1')
    expect(status.status).toBe('needs-reauth')
    expect(status.resources.map(item => item.activity)).toEqual(['stopped', 'stopped'])

    // A person connects again: core writes `live`. The worker goes on from the stored cursor.
    h.service.onPull = undefined
    await h.store.updateConnection('t1', 'c1', { status: 'live' })
    h.service.pulls.length = 0
    await worker.runOnce({ budgetMs: 60_000 })
    expect(
      h.service.pulls.find(p => p.connectionId === 'c1' && p.resource === 'issues')?.cursor,
    ).toBe('10')
    expect((await h.store.getConnection('t1', 'c1'))?.status).toBe('live')
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 30 })
  })

  it('reports needs-reauth that core wrote first, and writes nothing illegal', async () => {
    await h.connect('c1')
    h.service.onPull = async context => {
      // The HTTP client of core does this before it throws.
      await h.store.updateConnection('t1', context.connection.id, { status: 'needs-reauth' })
      throw new BiscuitError('NEEDS_REAUTH', 'GET /issues returned 401.')
    }
    const changes: WorkerEvents['status-change'][] = []
    const worker = h.worker()
    worker.on('status-change', change => changes.push(change))
    await worker.runOnce()
    expect(changes).toEqual([
      expect.objectContaining({ from: 'backfill', to: 'needs-reauth', written: false }),
    ])
  })
})

// The same test runs on the memory store and on the Postgres store (PGlite). Both have
// `store.lease`, so the worker uses `storeLease` by default.
const pglite = new PGlite()
afterAll(() => pglite.close())
let schemas = 0
async function postgresHarness(): Promise<Harness> {
  schemas += 1
  const store = postgresStore({
    db: pgliteDb(pglite),
    // A key for this test run only.
    encryptionKey: randomBytes(32).toString('base64'),
    schema: `worker_${schemas}`,
  })
  await store.migrate()
  return createHarness({ store })
}

describe.each([
  ['memoryStore', async () => createHarness()],
  ['postgresStore on PGlite', postgresHarness],
] as const)('many workers on one store: %s', (_name, makeHarness) => {
  beforeEach(async () => {
    h = await makeHarness()
  })

  it('never runs one resource in two workers at one time, and reads each page once', async () => {
    expect(h.store.lease).toBeTypeOf('function')
    for (const id of ['c1', 'c2', 'c3']) {
      await h.connect(id)
      h.seed(`account-${id}`, 'issues', 60)
      h.seed(`account-${id}`, 'comments', 40)
    }
    const active = new Map<string, number>()
    let overlaps = 0
    let peak = 0
    h.service.onPull = async (context, name) => {
      const key = `${context.connection.id}/${name}`
      const count = (active.get(key) ?? 0) + 1
      active.set(key, count)
      if (count > 1) overlaps += 1
      peak = Math.max(
        peak,
        [...active.values()].reduce((sum, value) => sum + value, 0),
      )
      await tick()
      await tick()
      active.set(key, (active.get(key) ?? 1) - 1)
    }
    // Three processes: each has its own runtime, all share the store.
    const workers = [1, 2, 3].map(() =>
      createWorker(h.biscuitAgain(), {
        tenants: ['t1'],
        now: h.now,
        sleep: h.sleep,
        slicePages: 2,
        perConnection: 2,
      }),
    )
    for (let round = 0; round < 40; round += 1) {
      await Promise.all(workers.map(worker => worker.runOnce()))
      h.clock.time += 10
    }
    expect(overlaps).toBe(0)
    // The workers did run at one time, on different resources.
    expect(peak).toBeGreaterThan(1)
    for (const id of ['c1', 'c2', 'c3']) {
      const after = await states(id)
      expect(after.issues).toMatchObject({ phase: 'poll', records: 60 })
      expect(after.comments).toMatchObject({ phase: 'poll', records: 40 })
    }
    // No page was read twice: each (connection, resource, cursor) shows once.
    const seen = h.service.pulls.map(p => `${p.connectionId}/${p.resource}/${p.cursor}`)
    expect(new Set(seen).size).toBe(seen.length)
    expect(await h.ids()).toHaveLength(300)
  })

  it('does not run a resource while another holder has the store lease', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 5)
    // Another worker holds the lease of `issues`, in the store.
    const other = await h.store.lease?.(`${STORE_LEASE_PREFIX}c1/issues`, 60_000)
    expect(other).toBeDefined()
    const worker = h.worker()
    const blocked = await worker.runOnce()
    expect(blocked).toMatchObject({ runs: 1, skipped: 1, due: 1 })
    expect(h.service.pulls.map(pull => pull.resource)).toEqual(['comments'])
    await other?.release()
    expect(await worker.runOnce()).toMatchObject({ runs: 1, due: 0 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 5 })
  })

  it('drops the page of a holder that lost the store lease during the pull', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    // Keeps each lease that the store gives, so the test can take one away.
    const given = new Map<string, Lease>()
    const lease = h.store.lease!.bind(h.store)
    h.store.lease = async (key, ttlMs) => {
      const made = await lease(key, ttlMs)
      if (made) given.set(key, made)
      return made
    }
    let steal = true
    h.service.onPull = async (_context, name) => {
      if (!steal || name !== 'issues') return
      steal = false
      // The lease row goes to another holder, as after an expiry and a takeover.
      const key = `${STORE_LEASE_PREFIX}c1/issues`
      await given.get(key)?.release()
      expect(await lease(key, 60_000)).toBeDefined()
    }
    const worker = h.worker()
    const summary = await worker.runOnce({ connectionIds: ['c1'] })
    expect(summary.pages).toBe(1) // comments
    expect((await states('c1')).issues).toBeUndefined()
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toEqual([])
  })
})

describe('the store lease', () => {
  it('takes over after a dead worker, when the lease expires in the store', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 5)
    // A worker took each lease and died: it never releases.
    expect(await h.store.lease?.(`${STORE_LEASE_PREFIX}c1/issues`, 60_000)).toBeDefined()
    expect(await h.store.lease?.(`${STORE_LEASE_PREFIX}c1/comments`, 60_000)).toBeDefined()
    const worker = h.worker({ leaseMs: 60_000 })
    expect(await worker.runOnce()).toMatchObject({ runs: 0, skipped: 2, due: 2, pages: 0 })
    h.clock.time += 59_999
    expect(await worker.runOnce()).toMatchObject({ runs: 0, skipped: 2 })
    // The memory store reads the clock of the harness: one time to live later, the lease is free.
    h.clock.time += 1
    expect(await worker.runOnce()).toMatchObject({ runs: 2, due: 0 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 5 })
  })

  it('renews before the write of each page, so a long turn keeps the lease', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 50)
    h.service.onPull = (_context, name) => {
      // Each pull takes 40 seconds. Five pages take longer than one time to live.
      if (name === 'issues') h.clock.time += 40_000
    }
    const worker = h.worker({ leaseMs: 60_000, sliceMs: 600_000 })
    await worker.runOnce({ connectionIds: ['c1'] })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 50 })
    // Released at the end: another holder gets it at once.
    expect(await h.store.lease?.(`${STORE_LEASE_PREFIX}c1/issues`, 1000)).toBeDefined()
  })

  it('drops a page whose pull outlived the time to live', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    let slow = true
    h.service.onPull = (_context, name) => {
      if (slow && name === 'issues') h.clock.time += 120_000
    }
    const worker = h.worker({ leaseMs: 60_000 })
    const summary = await worker.runOnce({ connectionIds: ['c1'] })
    expect(summary.pages).toBe(1) // comments
    expect((await states('c1')).issues).toBeUndefined()
    slow = false
    await worker.runOnce({ budgetMs: 1000 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 30 })
  })

  it('storeLease: a stale holder gets false from renew and expiresAt 0', async () => {
    const provider = storeLease(
      { lease: (key, ttlMs) => h.store.lease!(key, ttlMs) },
      { ttlMs: 60_000, renewEveryMs: 0, now: h.now },
    )
    const first = await provider.acquire('k')
    expect(first?.expiresAt).toBe(START + 60_000)
    expect(await provider.acquire('k')).toBeUndefined()
    h.clock.time += 30_000
    expect(await first?.renew?.()).toBe(true)
    expect(first?.expiresAt).toBe(START + 90_000)
    h.clock.time += 60_000
    const second = await provider.acquire('k')
    expect(second).toBeDefined()
    expect(await first?.renew?.()).toBe(false)
    expect(first?.expiresAt).toBe(0)
    await first?.release()
    expect(await provider.acquire('k')).toBeUndefined()
  })
})

describe('the connections of the store', () => {
  it('needs no tenants option when the store has listSyncableConnections', async () => {
    await h.connect('c1')
    await h.connect('c2', { tenant: 't2' })
    await h.connect('gone', { tenant: 't3', status: 'removed' })
    h.seed('account-c1', 'issues', 3)
    h.seed('account-c2', 'issues', 4)
    const worker = createWorker(h.biscuit, { now: h.now, sleep: h.sleep })
    await worker.runOnce()
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 3 })
    expect((await states('c2')).issues).toMatchObject({ phase: 'poll', records: 4 })
    expect(h.service.pulls.some(pull => pull.connectionId === 'gone')).toBe(false)
    expect((await worker.status('c2')).connectionId).toBe('c2')
  })

  it('syncs nothing with no tenants option on a store that cannot list', async () => {
    await h.connect('c1')
    delete (h.store as { listSyncableConnections?: unknown }).listSyncableConnections
    const worker = createWorker(h.biscuit, { now: h.now, sleep: h.sleep })
    expect(await worker.runOnce()).toMatchObject({ runs: 0, pages: 0 })
  })
})

describe('the deliveryLease fallback (a store with no lease)', () => {
  beforeEach(() => {
    delete (h.store as { lease?: unknown }).lease
  })

  it('does not run a resource while a dead worker holds its lease, and takes over after it', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 5)
    // A worker took the lease of each resource and died: it never releases.
    const dead = deliveryLease(h.store, { now: h.now, leaseMs: 60_000 })
    expect(await dead.acquire('c1/issues')).toBeDefined()
    expect(await dead.acquire('c1/comments')).toBeDefined()

    const worker = h.worker({ leaseMs: 60_000 })
    const blocked = await worker.runOnce()
    expect(blocked).toMatchObject({ runs: 0, skipped: 2, due: 2, pages: 0 })
    expect(h.service.pulls).toEqual([])

    // Two windows later at most, the lease is free again. No one had to clean up.
    h.clock.time += 120_000
    const free = await worker.runOnce()
    expect(free).toMatchObject({ runs: 2, due: 0 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 5 })
  })

  it('drops a page whose pull outlived the lease', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    let slow = true
    h.service.onPull = (_context, name) => {
      // The process hangs for two minutes inside the pull.
      if (slow && name === 'issues') h.clock.time += 120_000
    }
    const worker = h.worker({ leaseMs: 60_000 })
    const summary = await worker.runOnce({ connectionIds: ['c1'] })
    expect(summary.pages).toBe(1) // comments
    expect((await states('c1')).issues).toBeUndefined()
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toEqual([])
    slow = false
    await worker.runOnce({ budgetMs: 1000 })
    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 30 })
  })
})

describe('the lease option', () => {
  it('uses the lease hook of the options', async () => {
    await h.connect('c1')
    const log: string[] = []
    const lease: LeaseProvider = {
      async acquire(key) {
        log.push(`acquire ${key}`)
        if (key === 'c1/comments') return undefined
        return {
          expiresAt: Number.POSITIVE_INFINITY,
          release: async () => void log.push(`release ${key}`),
        }
      },
    }
    const summary = await h.worker({ lease }).runOnce()
    expect(log).toEqual(['acquire c1/issues', 'release c1/issues', 'acquire c1/comments'])
    expect(summary).toMatchObject({ runs: 1, skipped: 1, due: 1 })
    expect(h.service.pulls.map(pull => pull.resource)).toEqual(['issues'])
  })

  it('still works with a store that has no releaseDelivery', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 30)
    delete (h.store as { releaseDelivery?: unknown }).releaseDelivery
    delete (h.store as { lease?: unknown }).lease
    const worker = h.worker({ slicePages: 1, leaseMs: 60_000 })
    await worker.runOnce()
    // The window is used up: the next turn waits for the next window.
    expect(await worker.runOnce()).toMatchObject({ pages: 0, skipped: 1, runs: 0 })
    // A claim near a window edge holds two windows, so two windows is the upper bound.
    h.clock.time += 120_000
    expect((await worker.runOnce()).pages).toBeGreaterThan(0)
  })
})

describe('fairness and bounds', () => {
  it('does not let a huge backfill starve the polls of other tenants', async () => {
    // Tenant t1: three connections with a huge backfill each.
    for (const id of ['big1', 'big2', 'big3']) {
      await h.connect(id)
      h.seed(`account-${id}`, 'issues', 5000)
      h.seed(`account-${id}`, 'comments', 5000)
    }
    // Tenant t2: one small connection, already live, with a poll that is due.
    await h.connect('small', { tenant: 't2', status: 'live' })
    for (const name of ['issues', 'comments']) {
      await h.store.setSyncState({
        connectionId: 'small',
        resource: name,
        phase: 'poll',
        cursor: '0',
        records: 0,
        nextRunAt: iso(START),
      })
    }
    h.seed('account-small', 'issues', 1)
    h.service.onPull = () => {
      h.clock.time += 100
    }
    const worker = h.worker({ concurrency: 1, slicePages: 5 })
    await worker.runOnce()

    const firstSmall = h.service.pulls.findIndex(pull => pull.connectionId === 'small')
    const lastSmall = h.service.pulls.map(pull => pull.connectionId).lastIndexOf('small')
    // One turn (5 pages) of each tenant in turn: the poll waits for 10 pages at most, not 3000.
    expect(firstSmall).toBeGreaterThanOrEqual(0)
    expect(firstSmall).toBeLessThanOrEqual(5)
    expect(lastSmall).toBeLessThanOrEqual(11)
    // Each backfill got one bounded turn in the pass.
    for (const id of ['big1', 'big2', 'big3']) {
      const after = await states(id)
      expect(after.issues).toMatchObject({ phase: 'backfill', cursor: '50' })
      expect(after.comments).toMatchObject({ phase: 'backfill', cursor: '50' })
    }
    expect((await states('small')).issues?.records).toBe(1)
  })

  it('bounds the pulls that run at one time, and runs one per connection', async () => {
    for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) {
      await h.connect(id)
      h.seed(`account-${id}`, 'issues', 20)
      h.seed(`account-${id}`, 'comments', 20)
    }
    let active = 0
    let peak = 0
    const perConnection = new Map<string, number>()
    let peakPerConnection = 0
    h.service.onPull = async context => {
      const id = context.connection.id
      active += 1
      perConnection.set(id, (perConnection.get(id) ?? 0) + 1)
      peak = Math.max(peak, active)
      peakPerConnection = Math.max(peakPerConnection, perConnection.get(id) ?? 0)
      await tick()
      active -= 1
      perConnection.set(id, (perConnection.get(id) ?? 1) - 1)
    }
    await h.worker({ concurrency: 3 }).runOnce({ budgetMs: 60_000 })
    expect(peak).toBe(3)
    expect(peakPerConnection).toBe(1)
    expect(await h.ids()).toHaveLength(200)
  })

  it('stops at the budget of runOnce and says what is left', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 1000)
    h.service.onPull = () => {
      h.clock.time += 1000
    }
    const worker = h.worker({ concurrency: 1 })
    const summary = await worker.runOnce({ budgetMs: 5000 })
    // One page takes one second. No page starts after the budget.
    expect(summary.pages).toBe(5)
    expect(h.clock.time).toBe(START + 5000)
    expect(summary.budgetExhausted).toBe(true)
    expect(summary.due).toBeGreaterThan(0)
    const after = await states('c1')
    expect((after.issues?.records ?? 0) + (after.comments?.records ?? 0)).toBe(50)

    // The next cron call goes on.
    const next = await worker.runOnce({ budgetMs: 5000 })
    expect(next.pages).toBe(5)
  })

  it('does one bounded pass with no budget', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 1000)
    const summary = await h.worker({ slicePages: 4 }).runOnce()
    expect(summary).toMatchObject({ passes: 1, pages: 5, due: 1, budgetExhausted: false })
  })

  it('limits runOnce to connectionIds', async () => {
    await h.connect('c1')
    await h.connect('c2')
    await h.worker().runOnce({ connectionIds: ['c2'] })
    expect(new Set(h.service.pulls.map(pull => pull.connectionId))).toEqual(new Set(['c2']))
  })

  it('takes the connections from the connections option', async () => {
    const c1 = await h.connect('c1', { tenant: 'elsewhere' })
    const worker = createWorker(h.biscuit, { connections: async () => [c1], now: h.now })
    expect((await worker.runOnce()).runs).toBe(2)
    expect((await worker.status('c1')).tenant).toBe('elsewhere')
  })
})

describe('start and stop', () => {
  it('runs the backfill, then polls on time, and says when it is idle', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 25)
    h.seed('account-c1', 'comments', 5)
    const worker = h.worker({ slicePages: 1, idleMs: 30_000 })
    const idle: WorkerEvents['idle'][] = []
    worker.on('idle', event => idle.push(event))
    worker.start()
    worker.start() // A second call does nothing.
    while (h.clock.time < START + 400_000) await tick()
    await worker.stop()

    expect((await states('c1')).issues).toMatchObject({ phase: 'poll', records: 25 })
    expect(idle.length).toBeGreaterThan(0)
    expect(Date.parse(idle[0]?.nextRunAt ?? '')).toBeGreaterThan(START)
    // `comments` polls each 60 seconds, `issues` each 300: the loop slept until each time.
    const polls = h.service.pulls.filter(
      pull => pull.cursor === '5' && pull.resource === 'comments',
    )
    expect(polls.length).toBeGreaterThanOrEqual(6)
    expect(polls.length).toBeLessThanOrEqual(7)
    const issuePolls = h.service.pulls.filter(pull => pull.cursor === 'since:25')
    expect(issuePolls).toHaveLength(1)
    // It never slept longer than idleMs.
    expect(Math.max(...h.sleeps)).toBeLessThanOrEqual(30_000)
    const pulls = h.service.pulls.length
    await tick()
    await tick()
    expect(h.service.pulls.length).toBe(pulls)
  })

  it('loses no page when stop() comes in the middle of a backfill', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 200)
    let release: (() => void) | undefined
    let entered = 0
    h.service.onPull = async (_context, name, cursor) => {
      if (name !== 'issues') return
      entered += 1
      if (cursor === '70') {
        // The pull of page 8 hangs in flight until the test lets it go.
        await new Promise<void>(resolve => {
          release = resolve
        })
      }
    }
    const worker = h.worker({ slicePages: 3 })
    worker.start()
    while (!release) await tick()
    expect(entered).toBe(8)

    let stopped = false
    const stopping = worker.stop().then(() => {
      stopped = true
    })
    await tick()
    await tick()
    // stop() waits for the page in flight.
    expect(stopped).toBe(false)
    release()
    await stopping
    expect(stopped).toBe(true)

    // The page in flight is stored, with its cursor. Nothing ran after it.
    const state = (await states('c1')).issues
    expect(state).toMatchObject({ phase: 'backfill', cursor: '80', records: 80 })
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toHaveLength(80)
    expect(entered).toBe(8)

    // The next process reads the rest: each page one time, no gap.
    h.service.onPull = undefined
    await createWorker(h.biscuitAgain(), { tenants: ['t1'], now: h.now }).runOnce({
      budgetMs: 60_000,
    })
    const cursors = h.service.pulls.filter(pull => pull.resource === 'issues').map(p => p.cursor)
    expect(cursors).toEqual([
      undefined,
      ...Array.from({ length: 19 }, (_, i) => String((i + 1) * 10)),
    ])
    expect((await h.ids()).filter(id => id.startsWith('issues-'))).toHaveLength(200)
  })

  it('stop({ abort: true }) aborts a pull in flight and keeps the cursor of the last stored page', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 50)
    let hanging = false
    h.service.onPull = async (context, name, cursor) => {
      if (name !== 'issues' || cursor !== '20') return
      hanging = true
      await new Promise<void>((_resolve, reject) => {
        context.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    const worker = h.worker()
    worker.start()
    while (!hanging) await tick()
    await worker.stop({ abort: true })
    const state = (await states('c1')).issues
    expect(state).toMatchObject({ cursor: '20', records: 20 })
    expect(state?.error).toBeUndefined()
  })

  it('waits for a runOnce in flight', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 100)
    h.service.onPull = () => tick()
    const worker = h.worker()
    const run = worker.runOnce({ budgetMs: 60_000 })
    await tick()
    await worker.stop()
    const summary = await run
    expect(summary.due).toBeGreaterThan(0)
    const state = (await states('c1')).issues
    expect(state?.records).toBe(Number(state?.cursor))
  })
})

describe('status', () => {
  it('says plainly that the percent is not known with no total', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 100)
    h.seed('account-c1', 'comments', 5)
    const worker = h.worker({ slicePages: 3 })
    expect((await worker.status('c1')).resources.map(item => item.activity)).toEqual([
      'not-started',
      'not-started',
    ])
    await worker.runOnce()
    const status = await worker.status('c1')
    expect(status).toMatchObject({ connectionId: 'c1', tenant: 't1', connector: 'acme' })
    expect(status.status).toBe('backfill')
    expect(status.resources).toEqual([
      {
        resource: 'issues',
        types: ['issue'],
        phase: 'backfill',
        activity: 'backfill',
        running: false,
        records: 30,
        pollSeconds: 300,
        lastRunAt: iso(START),
        nextRunAt: iso(START),
        failures: 0,
      },
      {
        resource: 'comments',
        types: ['comment'],
        phase: 'poll',
        activity: 'polling',
        running: false,
        records: 5,
        pollSeconds: 60,
        lastRunAt: iso(START),
        nextRunAt: iso(START + 60_000),
        failures: 0,
      },
    ])
    expect(status.backfill).toEqual({
      resourcesDone: 1,
      resourcesTotal: 2,
      records: 35,
      known: false,
      note:
        'The backfill finished 1 of 2 resources and read 35 records. ' +
        'The service gives no total, so the percent is not known.',
    })
    expect(status.backfill.percent).toBeUndefined()

    await worker.runOnce({ budgetMs: 1000 })
    expect((await worker.status('c1')).backfill).toMatchObject({ percent: 100, known: true })
  })

  it('gives a percent when the host app can estimate the total', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 100)
    h.seed('account-c1', 'comments', 5)
    const worker = h.worker({
      slicePages: 3,
      estimateTotal: (_connection, resource) => (resource.name === 'issues' ? 100 : undefined),
    })
    await worker.runOnce()
    expect((await worker.status('c1')).backfill).toMatchObject({
      known: true,
      total: 105,
      percent: 33,
    })
  })

  it('shows that a pull runs in this process', async () => {
    await h.connect('c1')
    let seen: boolean | undefined
    const worker = h.worker()
    h.service.onPull = async (_context, name) => {
      if (name === 'issues') seen = (await worker.status('c1')).resources[0]?.running
    }
    await worker.runOnce()
    expect(seen).toBe(true)
    expect((await worker.status('c1')).resources[0]?.running).toBe(false)
  })

  it('fails for a connection that no tenant of the worker has', async () => {
    await h.connect('c1', { tenant: 't9' })
    await expect(h.worker().status('c1')).rejects.toThrow(/not found/)
    expect((await h.worker().status('c1', { tenant: 't9' })).tenant).toBe('t9')
  })
})

describe('the machine and core', () => {
  it('agrees with the status that core gives a new connection', async () => {
    const withSync = await h.biscuit.connections.createWithToken('acme', {
      caller: { tenant: 't1' },
      credentials: { accessToken: TOKEN },
    })
    const withoutSync = await h.biscuit.connections.createWithToken('plain', {
      caller: { tenant: 't1' },
      credentials: { accessToken: TOKEN },
    })
    expect(withSync.status).toBe(initialStatus(true))
    expect(withoutSync.status).toBe(initialStatus(false))
  })

  it('logs with fields and with no token', async () => {
    await h.connect('c1')
    h.seed('account-c1', 'issues', 5)
    h.service.onPull = (_context, name) => {
      if (name === 'comments') throw new Error(`Authorization: Bearer ${TOKEN}`)
    }
    const lines: unknown[] = []
    const log =
      (level: string) =>
      (message: string, fields?: unknown): void =>
        void lines.push({ level, message, fields })
    await h
      .worker({
        logger: { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') },
      })
      .runOnce()
    expect(lines).toContainEqual(
      expect.objectContaining({ level: 'warn', message: 'A pull failed. The worker backs off.' }),
    )
    expect(lines).toContainEqual(expect.objectContaining({ level: 'debug' }))
    expect(JSON.stringify(lines)).not.toContain(TOKEN)
  })
})

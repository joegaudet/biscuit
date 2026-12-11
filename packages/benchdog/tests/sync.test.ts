import { harness, type Harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { benchdog } from '../src/index.js'
import {
  BASE_URL,
  DASHBOARD_URL,
  benchdogRoutes,
  entry,
  world,
  type World,
} from './fake-benchdog.js'

async function setup(
  settings: Record<string, number | string> = {},
): Promise<{ h: Harness; state: World }> {
  const state = world()
  const h = await harness(benchdog, {
    connection: { meta: { baseUrl: BASE_URL, dashboardUrl: DASHBOARD_URL } },
    settings: { auditPageSize: 2, backfillDays: 0, ...settings },
    routes: service => void benchdogRoutes(service, state),
  })
  return { h, state }
}

const ids = (records: readonly { type: string; id: string }[]) =>
  records.map(record => `${record.type}:${record.id}`)
const flagRef = (id: string) => ({ connector: 'benchdog', type: 'flag', id })

describe('flags', () => {
  it('backfills the flag set of each environment, one environment for each page', async () => {
    const { h } = await setup()
    const run = await h.sync('flags')
    expect(run.done).toBe(true)
    expect(run.pages).toHaveLength(2)
    expect(ids(run.records)).toEqual([
      'flag:staging/new-checkout',
      'flag:staging/dark-mode',
      'flag:production/new-checkout',
      'segment:production/staff',
    ])
    expect(run.records[0]).toMatchObject({
      scope: 'staging',
      url: `${DASHBOARD_URL}/#/flags/new-checkout`,
    })
    expect(JSON.parse(run.pages.at(-1)?.nextPoll ?? '{}')).toEqual({
      phase: 'poll',
      seqs: { staging: 2, production: 5 },
    })
    expect(await h.store.getRecord('tenant-1', flagRef('staging/dark-mode'))).toBeDefined()
    h.verify()
  })

  it('resumes a backfill from the cursor of the first page', async () => {
    const { h } = await setup()
    const first = await h.sync('flags', { maxPages: 1 })
    expect(first.done).toBe(false)
    h.service.reset()
    const rest = await h.sync('flags', { cursor: first.cursors[0] as string })
    expect(rest.done).toBe(true)
    expect(ids(rest.records)).toEqual(['flag:production/new-checkout', 'segment:production/staff'])
    // The resumed pass does not read the environment list or staging again.
    expect(h.service.requests.map(request => request.path)).toEqual([
      '/environments/production/audit',
      '/environments/production/flags',
    ])
  })

  it('polls the audit log and applies each new entry in order', async () => {
    const { h, state } = await setup()
    const backfill = await h.sync('flags')
    const nextPoll = backfill.pages.at(-1)?.nextPoll as string
    state.audit.production?.push(
      entry('production', 6, {
        flag: 'new-checkout',
        action: 'flag.kill',
        after: { key: 'new-checkout', enabled: false },
      }),
      entry('production', 7, {
        flag: 'beta',
        action: 'flag.create',
        after: { key: 'beta', enabled: true },
      }),
      entry('production', 8, {
        flag: 'beta',
        action: 'flag.delete',
        before: { key: 'beta', enabled: true },
      }),
      entry('production', 9, {
        segment: 'staff',
        action: 'segment.delete',
        before: { expression: {} },
      }),
      entry('production', 10, {
        flag: 'new-checkout',
        action: 'flag.update',
        after: { key: 'new-checkout', enabled: true },
      }),
    )
    h.service.reset()
    const poll = await h.sync('flags', { cursor: nextPoll })
    expect(poll.done).toBe(true)
    // Staging has no news: one request. Production has 5 entries in pages of 2: three requests.
    expect(
      h.service.requests.map(request => `${request.path}?${request.query.toString()}`),
    ).toEqual([
      '/environments?',
      '/environments/staging/audit?limit=2',
      '/environments/production/audit?limit=2',
      '/environments/production/audit?limit=2&before=9',
      '/environments/production/audit?limit=2&before=7',
    ])
    expect(poll.changes.map(change => change.op)).toEqual([
      'upsert',
      'upsert',
      'delete',
      'delete',
      'upsert',
    ])
    const flag = await h.store.getRecord('tenant-1', flagRef('production/new-checkout'))
    expect(flag?.data).toMatchObject({ enabled: true })
    expect(flag?.updatedAt).toBe('2026-12-12T10:00:00.000Z')
    expect(await h.store.getRecord('tenant-1', flagRef('production/beta'))).toBeUndefined()
    expect(
      await h.store.getRecord('tenant-1', {
        connector: 'benchdog',
        type: 'segment',
        id: 'production/staff',
      }),
    ).toBeUndefined()
    expect(JSON.parse(poll.pages.at(-1)?.nextPoll ?? '{}').seqs).toEqual({
      staging: 2,
      production: 10,
    })
  })

  it('gives no change when nothing is new', async () => {
    const { h } = await setup()
    const backfill = await h.sync('flags')
    const poll = await h.sync('flags', { cursor: backfill.pages.at(-1)?.nextPoll as string })
    expect(poll.changes).toEqual([])
    expect(poll.done).toBe(true)
  })

  it('backfills an environment that appears later', async () => {
    const { h, state } = await setup()
    const backfill = await h.sync('flags')
    state.environments.push({ name: 'canary', protected: false, promotesTo: null })
    state.flags.canary = { probe: { key: 'probe', enabled: true } }
    state.audit.canary = [
      entry('canary', 1, { flag: 'probe', action: 'flag.create', after: { key: 'probe' } }),
    ]
    const poll = await h.sync('flags', { cursor: backfill.pages.at(-1)?.nextPoll as string })
    expect(ids(poll.records)).toEqual(['flag:canary/probe'])
    expect(JSON.parse(poll.pages.at(-1)?.nextPoll ?? '{}').seqs.canary).toBe(1)
  })

  it('skips an environment where the user has no role', async () => {
    const { h, state } = await setup()
    state.forbidden.add('production')
    const run = await h.sync('flags')
    expect(run.done).toBe(true)
    expect(ids(run.records)).toEqual(['flag:staging/new-checkout', 'flag:staging/dark-mode'])
    expect(JSON.parse(run.pages.at(-1)?.nextPoll ?? '{}').seqs).toEqual({ staging: 2 })
  })

  it('reads one flag or segment again, and gives nothing for a deleted one', async () => {
    const { h } = await setup()
    const resource = benchdog.sync?.find(candidate => candidate.name === 'flags')
    const flag = await resource?.fetch?.(h.context(), flagRef('staging/dark-mode'))
    expect(flag).toMatchObject({ id: 'staging/dark-mode', data: { enabled: false } })
    expect(await resource?.fetch?.(h.context(), flagRef('staging/gone'))).toBeUndefined()
    const segment = await resource?.fetch?.(h.context(), {
      connector: 'benchdog',
      type: 'segment',
      id: 'production/staff',
    })
    expect(segment).toMatchObject({ type: 'segment', title: 'staff' })
  })

  it('refuses a cursor that is not its own', async () => {
    const { h } = await setup()
    await expect(h.sync('flags', { cursor: 'nope' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
  })
})

describe('audit', () => {
  it('backfills each entry, newest first, in pages', async () => {
    const { h } = await setup()
    const run = await h.sync('audit')
    expect(run.done).toBe(true)
    expect(ids(run.records)).toEqual([
      'audit_entry:staging/2',
      'audit_entry:staging/1',
      'audit_entry:production/5',
      'audit_entry:production/4',
      'audit_entry:production/3',
      'audit_entry:production/2',
      'audit_entry:production/1',
    ])
    expect(run.pages).toHaveLength(4)
    expect(JSON.parse(run.pages.at(-1)?.nextPoll ?? '{}')).toEqual({
      phase: 'poll',
      seqs: { staging: 2, production: 5 },
    })
  })

  it('resumes in the middle of an environment', async () => {
    const { h } = await setup()
    const first = await h.sync('audit', { maxPages: 2 })
    const rest = await h.sync('audit', { cursor: first.cursors[1] as string })
    expect(ids(rest.records)).toEqual([
      'audit_entry:production/3',
      'audit_entry:production/2',
      'audit_entry:production/1',
    ])
    expect(JSON.parse(rest.pages.at(-1)?.nextPoll ?? '{}').seqs).toEqual({
      staging: 2,
      production: 5,
    })
  })

  it('stops the backfill at `backfillDays`', async () => {
    const { h, state } = await setup({ backfillDays: 90 })
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    const recent = new Date(Date.now() - 86_400_000).toISOString()
    state.audit.production = [1, 2, 3, 4, 5].map(seq =>
      entry('production', seq, { flag: 'a', after: { key: 'a' }, at: seq >= 4 ? recent : old }),
    )
    state.audit.staging = []
    const run = await h.sync('audit')
    expect(ids(run.records)).toEqual(['audit_entry:production/5', 'audit_entry:production/4'])
    // Page 1 holds 5 and 4. Page 2 holds 3 and 2, which are too old: the backfill stops there.
    expect(h.service.requestsTo('GET', '/environments/{env}/audit')).toHaveLength(3)
    expect(JSON.parse(run.pages.at(-1)?.nextPoll ?? '{}').seqs.production).toBe(5)
  })

  it('polls the entries after the last seq, oldest first', async () => {
    const { h, state } = await setup()
    const backfill = await h.sync('audit')
    state.audit.staging?.push(
      entry('staging', 3, { flag: 'dark-mode', after: { key: 'dark-mode', enabled: true } }),
      entry('staging', 4, {
        flag: 'dark-mode',
        action: 'flag.kill',
        after: { key: 'dark-mode', enabled: false },
      }),
      entry('staging', 5, { flag: 'dark-mode', after: { key: 'dark-mode', enabled: true } }),
    )
    const poll = await h.sync('audit', { cursor: backfill.pages.at(-1)?.nextPoll as string })
    expect(ids(poll.records)).toEqual([
      'audit_entry:staging/3',
      'audit_entry:staging/4',
      'audit_entry:staging/5',
    ])
    expect(JSON.parse(poll.pages.at(-1)?.nextPoll ?? '{}').seqs).toEqual({
      staging: 5,
      production: 5,
    })
  })

  it('reads one entry again by its seq', async () => {
    const { h } = await setup()
    const resource = benchdog.sync?.find(candidate => candidate.name === 'audit')
    const target = { connector: 'benchdog', type: 'audit_entry', id: 'production/2' }
    expect(await resource?.fetch?.(h.context(), target)).toMatchObject({
      id: 'production/2',
      title: 'flag.update new-checkout',
    })
    expect(await resource?.fetch?.(h.context(), { ...target, id: 'production/99' })).toBeUndefined()
  })
})

describe('environments and approvals', () => {
  it('mirrors the environments', async () => {
    const { h } = await setup()
    const run = await h.sync('environments')
    expect(ids(run.records)).toEqual(['environment:staging', 'environment:production'])
  })

  it('mirrors the pending approvals and drops one that left the list', async () => {
    const { h, state } = await setup()
    const run = await h.sync('approvals')
    expect(run.records).toHaveLength(1)
    expect(run.records[0]).toMatchObject({
      type: 'approval',
      scope: 'production',
      title: 'putFlag new-checkout',
    })
    const target = { connector: 'benchdog', type: 'approval', id: run.records[0]!.id }
    expect(await h.store.getRecord('tenant-1', target)).toBeDefined()
    state.approvals.production![0]!.state = 'applied'
    const poll = await h.sync('approvals', { cursor: run.pages[0]?.nextPoll as string })
    expect(poll.changes).toEqual([{ op: 'delete', ref: target }])
    expect(await h.store.getRecord('tenant-1', target)).toBeUndefined()
  })
})

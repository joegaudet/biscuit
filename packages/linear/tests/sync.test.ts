import { relayPages, harness, graphqlErrors } from '@biscuit-ts/test-support'
import type { Change } from '@biscuit-ts/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { linear } from '../src/index.js'
import { issue, issues, SDL } from './fixtures.js'
import { lists, routes } from './routes.js'

const serviceOptions = SDL === undefined ? {} : { graphqlSchema: SDL }
const ids = (changes: readonly Change[]): string[] =>
  changes.map(change => (change.op === 'upsert' ? change.record.id : `-${change.ref.id}`))

afterEach(() => {
  vi.useRealTimers()
})

describe('the sync resources', () => {
  it('has one stream for each mirrored type', () => {
    expect(linear.sync?.map(resource => [resource.name, resource.types])).toEqual([
      ['teams', ['team']],
      ['users', ['user']],
      ['workflow-states', ['workflow_state']],
      ['labels', ['issue_label']],
      ['cycles', ['cycle']],
      ['projects', ['project']],
      ['issues', ['issue']],
      ['comments', ['comment']],
    ])
  })

  it('reads each stream to the end and writes the mirror', async () => {
    const h = await harness(linear, {
      routes,
      serviceOptions,
      settings: { pageSize: 2 },
      mode: 'development',
    })
    for (const resource of linear.sync ?? []) {
      const run = await h.sync(resource.name)
      expect(run.done, resource.name).toBe(true)
      const expected = Object.values(lists).find(list => list.length === run.records.length)
      expect(expected, resource.name).toBeDefined()
    }
    const page = await h.biscuit.query({ type: 'work-item', shared: true, limit: 50 }, h.caller)
    expect(page.records.map(record => record.id).sort()).toEqual([
      'ENG-42',
      'ENG-43',
      'ENG-44',
      'ENG-45',
      'ENG-46',
      'project-apollo',
      'project-planned',
      'project-shared',
    ])
    // The issue URL in a comment made a link to the issue.
    const links = await h.biscuit.links(
      { connector: 'linear', type: 'issue', id: 'ENG-45' },
      h.caller,
    )
    expect(links).toContainEqual({
      from: { connector: 'linear', type: 'comment', id: 'comment-5' },
      to: { connector: 'linear', type: 'issue', id: 'ENG-45' },
      relation: 'mentions',
      source: 'url',
    })
    h.verify()
  })
})

describe('the backfill of issues', () => {
  it('bounds the first sync by `backfillDays`, newest first, with modest pages', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    const h = await harness(linear, { routes, serviceOptions })
    const run = await h.sync('issues', { apply: false })
    const sent = h.service.requests.map(request => request.graphql?.variables)
    expect(sent).toEqual([
      {
        first: 50,
        orderBy: 'updatedAt',
        includeArchived: false,
        // 90 days before the first of December.
        filter: { updatedAt: { gt: '2026-09-02T00:00:00.000Z' } },
      },
    ])
    expect(ids(run.changes)).toEqual(['ENG-46', 'ENG-45', 'ENG-44', 'ENG-43', 'ENG-42', '-OPS-7'])
    h.verify()
  })

  it('reads the settings: days, page size and archived records', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'))
    const h = await harness(linear, {
      routes,
      settings: { backfillDays: 7, pageSize: 500, includeArchived: true },
    })
    await h.sync('issues', { apply: false, maxPages: 1 })
    expect(h.service.requests[0]?.graphql?.variables).toMatchObject({
      first: 100,
      includeArchived: true,
      filter: { updatedAt: { gt: '2026-11-24T00:00:00.000Z' } },
    })
    const all = await harness(linear, { routes, settings: { backfillDays: 0 } })
    await all.sync('issues', { apply: false, maxPages: 1 })
    expect(all.service.requests[0]?.graphql?.variables).not.toHaveProperty('filter')
  })

  it('does not bound the small lists', async () => {
    const h = await harness(linear, { routes })
    await h.sync('teams', { apply: false })
    await h.sync('projects', { apply: false })
    for (const request of h.service.requests) {
      expect(request.graphql?.variables).not.toHaveProperty('filter')
    }
    await h.sync('users', { apply: false })
    expect(h.service.requests.at(-1)?.graphql?.variables).toMatchObject({ includeDisabled: true })
  })

  it('pages with the Relay cursor and resumes from a stored cursor', async () => {
    const h = await harness(linear, { routes, serviceOptions, settings: { pageSize: 2 } })
    const full = await h.sync('issues', { apply: false })
    expect(full.pages.map(page => ids(page.changes))).toEqual([
      ['ENG-46', 'ENG-45'],
      ['ENG-44', 'ENG-43'],
      ['ENG-42', '-OPS-7'],
    ])
    expect(full.pages.map(page => page.done)).toEqual([false, false, true])
    expect(h.service.requests.map(request => request.graphql?.variables['after'])).toEqual([
      undefined,
      'cursor-2',
      'cursor-4',
    ])

    // A worker that stopped after page 1 goes on with the cursor of page 1.
    const again = await harness(linear, { routes, serviceOptions, settings: { pageSize: 2 } })
    const resumed = await again.sync('issues', { apply: false, cursor: full.cursors[0] as string })
    expect(resumed.pages.map(page => ids(page.changes))).toEqual([
      ['ENG-44', 'ENG-43'],
      ['ENG-42', '-OPS-7'],
    ])
    // The filter of the pass is in the cursor: each page has the same one.
    const filters = [...h.service.requests, ...again.service.requests].map(
      request =>
        (request.graphql?.variables['filter'] as { updatedAt: { gt: string } }).updatedAt.gt,
    )
    expect(new Set(filters).size).toBe(1)
    // The end of the resumed pass is the end of the full pass.
    expect(resumed.pages.at(-1)?.nextPoll).toBe(full.pages.at(-1)?.nextPoll)
  })

  it('refuses a cursor that it did not make', async () => {
    const h = await harness(linear, { routes })
    await expect(h.sync('issues', { cursor: 'not-json' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
  })
})

describe('the incremental poll', () => {
  it('starts the next poll after the newest record of the pass', async () => {
    const h = await harness(linear, { routes, settings: { pageSize: 2 } })
    const full = await h.sync('issues', { apply: false })
    const last = full.pages.at(-1)
    // ENG-44 is the newest of the fixtures: 44 % 15 = 14, so the 24th of November.
    expect(last?.nextPoll).toBe(JSON.stringify({ since: '2026-11-24T08:00:00.000Z' }))
    expect(last?.cursor).toBe(last?.nextPoll)

    h.service.reset()
    const changed = issue(47, { updatedAt: '2026-11-30T10:00:00.000Z' })
    h.service.graphql('Issues', relayPages([changed]))
    const poll = await h.sync('issues', { apply: false, cursor: last?.nextPoll as string })
    expect(h.service.requests.map(request => request.graphql?.variables)).toEqual([
      {
        first: 2,
        orderBy: 'updatedAt',
        // A poll reads archived records too.
        includeArchived: true,
        filter: { updatedAt: { gt: '2026-11-24T08:00:00.000Z' } },
      },
    ])
    expect(ids(poll.changes)).toEqual(['ENG-47'])
    expect(poll.pages[0]).toMatchObject({
      done: true,
      nextPoll: JSON.stringify({ since: '2026-11-30T10:00:00.000Z' }),
    })
  })

  it('keeps the time of the last poll when nothing changed', async () => {
    const h = await harness(linear, { routes })
    h.service.graphql('Issues', relayPages([]))
    const since = JSON.stringify({ since: '2026-11-24T08:00:00.000Z' })
    const poll = await h.sync('issues', { apply: false, cursor: since })
    expect(poll.changes).toEqual([])
    expect(poll.pages[0]).toEqual({ changes: [], cursor: since, done: true, nextPoll: since })
  })

  it('reads all of a small list again when the first sync was empty', async () => {
    const h = await harness(linear, { routes })
    h.service.graphql('Teams', relayPages([]))
    const first = await h.sync('teams', { apply: false })
    expect(first.pages[0]?.nextPoll).toBe('{}')
    await h.sync('teams', { apply: false, cursor: '{}' })
    expect(h.service.requests.at(-1)?.graphql?.variables).toEqual({
      first: 50,
      orderBy: 'updatedAt',
      includeArchived: true,
    })
  })

  it('marks a trashed issue as deleted', async () => {
    const h = await harness(linear, { routes, mode: 'development' })
    await h.sync('issues')
    h.service.graphql('Issues', relayPages([{ ...issues[0], trashed: true }]))
    const poll = await h.sync('issues', {
      cursor: JSON.stringify({ since: '2026-11-24T08:00:00.000Z' }),
    })
    expect(poll.records[0]).toMatchObject({ id: 'ENG-46', deleted: true })
    expect(
      await h.biscuit.get({ connector: 'linear', type: 'issue', id: 'ENG-46' }, h.caller),
    ).toBeUndefined()
  })
})

describe('fetch', () => {
  it('reads one record again by its ref', async () => {
    const h = await harness(linear, { routes, serviceOptions })
    const resource = linear.sync?.find(candidate => candidate.name === 'issues')
    const record = await resource?.fetch?.(h.context(), {
      connector: 'linear',
      type: 'issue',
      id: 'ENG-45',
    })
    expect(record).toMatchObject({ id: 'ENG-45', shared: { state: 'done' } })
    expect(h.service.requests[0]?.graphql?.variables).toEqual({ id: 'ENG-45' })
  })

  it('gives nothing for a record that is gone, and throws for another error', async () => {
    const h = await harness(linear, { routes })
    const resource = linear.sync?.find(candidate => candidate.name === 'issues')
    const gone = { connector: 'linear', type: 'issue', id: 'ENG-999' }
    expect(await resource?.fetch?.(h.context(), gone)).toBeUndefined()
    h.service.graphql('Issue', () => graphqlErrors('Internal server error'))
    await expect(resource?.fetch?.(h.context(), gone)).rejects.toMatchObject({ code: 'UPSTREAM' })
  })
})

import type { MirrorRecord } from '@biscuit-ts/core'
import { harness } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import { createSync, notion, readContent } from '../src/index.js'
import {
  ADA_ID,
  COMMENT_ID,
  connection,
  DATABASE_ID,
  DATA_SOURCE_ID,
  DISCUSSION_ID,
  DOC_ID,
  notionRoutes,
  OLD_ID,
  REPLY_ID,
  task,
  TASK_ID,
  world,
  type World,
} from './fixtures.js'

// The fixtures have fixed dates. The clock of the backfill limit is fixed too.
const NOW = new Date('2026-12-11T00:00:00.000Z')
const fixed = { ...notion, sync: createSync({ now: () => NOW }) }

async function setup(data: World = world(), settings: Record<string, number | boolean> = {}) {
  const h = await harness(fixed, {
    connection,
    settings: { syncPageSize: 1, ...settings },
    routes: service => notionRoutes(service, data),
  })
  return { h, data }
}

const ids = (records: readonly MirrorRecord[], type: string): string[] =>
  records.filter(record => record.type === type).map(record => record.id)

describe('pages', () => {
  it('backfills the pages of the last 90 days, with text, task and comments', async () => {
    const { h } = await setup()
    const run = await h.sync('pages')
    expect(run.done).toBe(true)
    // The third page is older than 90 days: the backfill stops there.
    expect(ids(run.records, 'page')).toEqual([TASK_ID, DOC_ID])
    expect(ids(run.records, 'task')).toEqual([TASK_ID])
    expect(ids(run.records, 'comment')).toEqual([COMMENT_ID, REPLY_ID])
    expect(ids(run.records, 'discussion')).toEqual([DISCUSSION_ID])

    const page = run.records.find(record => record.type === 'page' && record.id === TASK_ID)!
    // Two levels of blocks. The child page is not opened.
    expect(page.text).toContain('Goal\nRead the plan')
    expect(page.text).toContain('Details\nWrite the tests\nA child page')
    expect(page.scope).toBe(DATABASE_ID)
    const work = run.records.find(record => record.type === 'task')!
    expect(work.shared).toMatchObject({ type: 'work-item', state: 'in-progress', key: 'ENG-42' })
    const message = run.records.find(record => record.id === COMMENT_ID)!
    // A comment has the scope of its page.
    expect(message.scope).toBe(DATABASE_ID)

    const [first] = h.service.requestsTo('POST', '/search')
    expect(first!.body).toEqual({
      filter: { property: 'object', value: 'page' },
      sort: { timestamp: 'last_edited_time', direction: 'descending' },
      page_size: 1,
    })
    // The data source of the row is read one time, for the status groups.
    expect(h.service.requestsTo('GET', '/data_sources/{data_source_id}')).toHaveLength(1)
    h.verify()

    // The link pass finds the page URL in the text of the task page.
    const links = await h.biscuit.links(
      { connector: 'notion', type: 'page', id: TASK_ID },
      h.caller,
    )
    expect(links).toContainEqual({
      from: { connector: 'notion', type: 'page', id: TASK_ID },
      to: { connector: 'notion', type: 'page', id: DOC_ID },
      relation: 'mentions',
      source: 'url',
    })
  })

  it('resumes a backfill from the stored cursor', async () => {
    const { h } = await setup(world(), { backfillDays: 0 })
    const one = await h.sync('pages', { maxPages: 1 })
    expect(one.done).toBe(false)
    expect(ids(one.records, 'page')).toEqual([TASK_ID])
    const cursor = one.cursors.at(-1)!
    expect(JSON.parse(cursor)).toEqual({ c: 'cursor-1', top: '2026-12-10T12:00:00.000Z' })

    const rest = await h.sync('pages', { cursor })
    expect(rest.done).toBe(true)
    // `backfillDays: 0` reads each page, also the old one.
    expect(ids(rest.records, 'page')).toEqual([DOC_ID, OLD_ID])
    expect(rest.pages.at(-1)!.nextPoll).toBe('{"since":"2026-12-10T12:00:00.000Z"}')
  })

  it('polls: reads the newer edits and stops at the last edit time it saw', async () => {
    const { h, data } = await setup()
    const backfill = await h.sync('pages')
    const since = backfill.pages.at(-1)!.nextPoll!
    h.service.reset()

    // Nothing changed: one search request, and only the newest page is read again.
    const quiet = await h.sync('pages', { cursor: since })
    expect(ids(quiet.records, 'page')).toEqual([TASK_ID])
    expect(h.service.requestsTo('POST', '/search')).toHaveLength(2)
    expect(quiet.pages.at(-1)!.nextPoll).toBe(since)

    // The old page changes. The poll reads it and the pages of the same last edit time.
    data.pages = data.pages.map(page =>
      page.id === OLD_ID ? { ...page, last_edited_time: '2026-12-10T15:00:00.000Z' } : page,
    )
    const poll = await h.sync('pages', { cursor: since })
    expect(ids(poll.records, 'page')).toEqual([OLD_ID, TASK_ID])
    expect(poll.pages.at(-1)!.nextPoll).toBe('{"since":"2026-12-10T15:00:00.000Z"}')
  })

  it('keeps the pages when the integration cannot read comments', async () => {
    const data = world()
    data.commentsForbidden = true
    const { h } = await setup(data, { backfillDays: 0 })
    const run = await h.sync('pages')
    expect(ids(run.records, 'page')).toEqual([TASK_ID, DOC_ID, OLD_ID])
    expect(ids(run.records, 'comment')).toEqual([])
    // It asks one time, then the cursor remembers the answer for the pass.
    expect(h.service.requestsTo('GET', '/comments')).toHaveLength(1)
    expect(JSON.parse(run.cursors[0]!)).toMatchObject({ nc: true })
  })

  it('reads no comments with syncComments: false', async () => {
    const { h } = await setup(world(), { syncComments: false })
    const run = await h.sync('pages')
    expect(ids(run.records, 'comment')).toEqual([])
    expect(h.service.requestsTo('GET', '/comments')).toHaveLength(0)
  })

  it('removes the task record of a row that has no status any more', async () => {
    const data = world()
    data.pages = [{ ...task, properties: { Name: task.properties['Name']! } }]
    const { h } = await setup(data)
    const run = await h.sync('pages')
    expect(run.changes).toContainEqual({
      op: 'delete',
      ref: { connector: 'notion', type: 'task', id: TASK_ID },
    })
  })

  it('refuses a cursor that is not its own', async () => {
    const { h } = await setup()
    await expect(h.sync('pages', { cursor: 'not json' })).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    })
  })
})

describe('page content', () => {
  it('stops at the request limit, the depth and the text length', async () => {
    const { h } = await setup()
    const http = h.context().http
    const limits = { maxBlockDepth: 2, maxBlockRequests: 10, maxTextLength: 20_000 }
    expect(await readContent(http, TASK_ID, { ...limits, maxBlockDepth: 1 })).toBe(
      `Goal\nRead the plan https://www.notion.so/Launch-plan-${DOC_ID.replaceAll('-', '')}\nDetails\nA child page`,
    )
    h.service.reset()
    await readContent(http, TASK_ID, { ...limits, maxBlockRequests: 1 })
    expect(h.service.requests).toHaveLength(1)
    expect(await readContent(http, TASK_ID, { ...limits, maxTextLength: 6 })).toBe('Goal\nR')
    h.service.reset()
    expect(await readContent(http, TASK_ID, { ...limits, maxBlockDepth: 0 })).toBe('')
    expect(h.service.requests).toHaveLength(0)
  })
})

describe('data sources and users', () => {
  it('syncs each data source and its database', async () => {
    const { h } = await setup()
    const run = await h.sync('data_sources')
    expect(ids(run.records, 'data_source')).toEqual([DATA_SOURCE_ID])
    expect(ids(run.records, 'database')).toEqual([DATABASE_ID])
    expect(h.service.requestsTo('POST', '/search')[0]!.body).toMatchObject({
      filter: { property: 'object', value: 'data_source' },
    })
    expect(run.pages.at(-1)!.nextPoll).toBe('{"since":"2026-12-01T09:00:00.000Z"}')
  })

  it('syncs the users and starts again at the next poll', async () => {
    const { h } = await setup()
    const run = await h.sync('users')
    expect(run.records.map(record => record.title)).toEqual(['Ada Lovelace', 'Biscuit'])
    expect(run.pages.at(-1)).toMatchObject({ done: true, nextPoll: '{}' })
    expect(h.service.requestsTo('GET', '/users')[0]!.query.get('start_cursor')).toBeNull()
  })
})

describe('fetch', () => {
  it('reads one record again, for each type', async () => {
    const { h } = await setup()
    const context = h.context()
    const [pages, sources, users] = fixed.sync
    const at = (type: string, id: string) => ({ connector: 'notion', type, id })
    expect(await pages!.fetch!(context, at('page', TASK_ID))).toMatchObject({
      type: 'page',
      title: 'Ship the connector',
    })
    expect(await pages!.fetch!(context, at('task', TASK_ID))).toMatchObject({
      type: 'task',
      shared: { state: 'in-progress' },
    })
    expect(await pages!.fetch!(context, at('task', DOC_ID))).toBeUndefined()
    expect(await pages!.fetch!(context, at('comment', COMMENT_ID))).toMatchObject({
      type: 'comment',
      scope: DATABASE_ID,
      shared: { type: 'message', body: 'Is this ready?' },
    })
    expect(await sources!.fetch!(context, at('data_source', DATA_SOURCE_ID))).toMatchObject({
      title: 'Tasks',
    })
    expect(await sources!.fetch!(context, at('database', DATABASE_ID))).toMatchObject({
      type: 'database',
    })
    expect(await users!.fetch!(context, at('user', ADA_ID))).toMatchObject({
      shared: { type: 'person' },
    })
    // A record that is gone, or not shared any more: Notion answers 404.
    expect(
      await pages!.fetch!(context, at('page', '00000000-0000-4000-8000-000000000000')),
    ).toBeUndefined()
  })
})

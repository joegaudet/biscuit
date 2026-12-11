import { isBiscuitError } from '@biscuit-ts/core'
import { harness, type Harness } from '@biscuit-ts/test-support'
import { afterEach, describe, expect, it } from 'vitest'
import { createSlack, DEFAULT_BACKFILL_DAYS } from '../src/index.js'
import {
  channels,
  connectionMeta,
  history,
  NOW,
  slackRoutes,
  TEAM,
  THREAD_ROOT,
} from './helpers.js'

const now = (): Date => NOW
const nowSeconds = Math.floor(NOW.getTime() / 1000)
const connector = createSlack({ now })
const connection = { account: TEAM, meta: connectionMeta }

const make = (settings: Record<string, number | string> = {}): Promise<Harness> =>
  harness(connector, { connection, routes: slackRoutes, settings, now })

const paths = (h: Harness): string[] => h.service.requests.map(request => request.path)
const bodies = (h: Harness, path: string): Record<string, string>[] =>
  h.service.requests
    .filter(request => request.path === path)
    .map(request => request.body as Record<string, string>)

const ALL_MESSAGES = [
  'C0DEV:1765411000.000100',
  'C0GENERAL:1765411200.000100',
  'C0GENERAL:1765411260.000200',
  'C0GENERAL:1765411320.000300',
  'C0GENERAL:1765411800.000400',
  'C0GENERAL:1765411900.000500',
  'D0ADA:1765410000.000100',
]
const ids = (records: readonly { type: string; id: string }[], type: string): string[] =>
  [...new Set(records.filter(record => record.type === type).map(record => record.id))].sort()

describe('messages: backfill', () => {
  it('reads each channel, each history page and each thread, then is done', async () => {
    const h = await make()
    const run = await h.sync('messages')
    expect(run.done).toBe(true)
    expect(ids(run.records, 'message')).toEqual(ALL_MESSAGES)
    expect(ids(run.records, 'thread')).toEqual([`C0GENERAL:${THREAD_ROOT}`])
    // One Slack call for each pull.
    expect(h.service.requests).toHaveLength(run.pages.length - 1)
    // The bot is not a member of #random, so its history is not read.
    expect(bodies(h, '/api/conversations.history').map(body => body['channel'])).toEqual([
      'C0GENERAL',
      'C0GENERAL',
      'C0DEV',
      'D0ADA',
    ])
    expect(bodies(h, '/api/conversations.list')[0]).toMatchObject({
      types: 'public_channel,private_channel,mpim,im',
      limit: '200',
    })
    h.verify()

    const stored = await h.biscuit.query({ type: 'message', shared: true, limit: 50 }, h.caller)
    expect(stored.records).toHaveLength(ALL_MESSAGES.length)
    expect(stored.records.every(record => record.scope === String(record.id).split(':')[0])).toBe(
      true,
    )
  })

  it('goes back `backfillDays` days and no further (default 90)', async () => {
    const h = await make()
    await h.sync('messages')
    const oldest = bodies(h, '/api/conversations.history').map(body => body['oldest'])
    expect(DEFAULT_BACKFILL_DAYS).toBe(90)
    expect(new Set(oldest)).toEqual(new Set([String(nowSeconds - 90 * 86_400)]))

    // 50 minutes: only the two newest messages of #general are in the window.
    const short = await make({ backfillDays: 50 / 1440 })
    const run = await short.sync('messages')
    expect(bodies(short, '/api/conversations.history')[0]?.['oldest']).toBe(
      String(nowSeconds - 3000),
    )
    expect(ids(run.records, 'message')).toEqual([
      'C0GENERAL:1765411800.000400',
      'C0GENERAL:1765411900.000500',
    ])
    expect(paths(short)).not.toContain('/api/conversations.replies')
  })

  it('resumes from a stored cursor, in the middle of a channel', async () => {
    const h = await make()
    const first = await h.sync('messages', { maxPages: 3 })
    expect(first.done).toBe(false)
    const cursor = first.cursors.at(-1)
    expect(JSON.parse(cursor!)).toMatchObject({ v: 1, queue: ['C0GENERAL'], listed: true })
    h.service.reset()

    // A new process: only the cursor is kept.
    const second = await (await make()).sync('messages', { cursor })
    expect(second.done).toBe(true)
    expect(ids([...first.records, ...second.records], 'message')).toEqual(ALL_MESSAGES)
    // The pass does not start from the beginning: the oldest bound is the one of the cursor.
    expect(JSON.parse(cursor!).oldest).toBe(String(nowSeconds - 90 * 86_400))
  })

  it('goes on after a rate limit', async () => {
    const h = await make()
    h.service.rateLimited({ retryAfter: 0, times: 2, path: '/api/conversations.history' })
    const run = await h.sync('messages')
    expect(run.done).toBe(true)
    expect(ids(run.records, 'message')).toEqual(ALL_MESSAGES)
  })

  it('throws RATE_LIMITED when the limit stays, and keeps the cursor of the caller', async () => {
    const h = await make()
    h.service.rateLimited({ retryAfter: 0, times: 50 })
    const resource = connector.sync!.find(item => item.name === 'messages')!
    const error = await resource.pull(h.context(), undefined).catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'RATE_LIMITED')).toBe(true)
  })

  it('skips a channel that the bot cannot read', async () => {
    const h = await harness(connector, {
      connection,
      now,
      routes: service => {
        slackRoutes(service)
        // The list says "member", but the history says no.
        service.on('POST', '/api/conversations.list', {
          ok: true,
          channels: [{ id: 'C0RANDOM', is_member: true }, channels[2]],
          response_metadata: { next_cursor: '' },
        })
      },
    })
    const run = await h.sync('messages')
    expect(run.done).toBe(true)
    expect(ids(run.records, 'message')).toEqual(['C0DEV:1765411000.000100'])
  })

  it('refuses a cursor that it did not write', async () => {
    const h = await make()
    const resource = connector.sync!.find(item => item.name === 'messages')!
    const error = await resource.pull(h.context(), 'not json').catch((caught: unknown) => caught)
    expect(isBiscuitError(error, 'INVALID_INPUT')).toBe(true)
  })
})

describe('messages: incremental poll', () => {
  const added = {
    type: 'message',
    user: 'U0GRACE',
    text: 'New after the backfill',
    ts: `${nowSeconds + 30}.000100`,
  }
  afterEach(() => {
    history['C0GENERAL'] = history['C0GENERAL']!.filter(message => message !== added)
  })

  it('reads only the messages since the last pass', async () => {
    const h = await make()
    const backfill = await h.sync('messages')
    const nextPoll = backfill.pages.at(-1)?.nextPoll
    // One minute of overlap with the start of the pass before.
    expect(JSON.parse(nextPoll!)).toEqual({ v: 1, since: String(nowSeconds - 60) })

    history['C0GENERAL'] = [added, ...history['C0GENERAL']!]
    h.service.reset()
    const poll = await h.sync('messages', { cursor: nextPoll })
    expect(poll.done).toBe(true)
    expect(ids(poll.records, 'message')).toEqual([`C0GENERAL:${added.ts}`])
    expect(new Set(bodies(h, '/api/conversations.history').map(body => body['oldest']))).toEqual(
      new Set([String(nowSeconds - 60)]),
    )
    expect(poll.pages.at(-1)?.nextPoll).toBe(nextPoll)
  })
})

describe('messages: fetch', () => {
  it('reads one message, a reply and a thread again', async () => {
    const h = await make()
    const resource = connector.sync!.find(item => item.name === 'messages')!
    const fetch = (type: string, id: string) =>
      resource.fetch!(h.context(), { connector: 'slack', type, id })

    expect(await fetch('message', 'C0GENERAL:1765411800.000400')).toMatchObject({
      type: 'message',
      text: 'Standup notes are in the doc.',
    })
    expect(bodies(h, '/api/conversations.history')[0]).toEqual({
      channel: 'C0GENERAL',
      latest: '1765411800.000400',
      oldest: '1765411800.000400',
      inclusive: 'true',
      limit: '1',
    })
    // A reply is not in the history of the channel.
    expect(await fetch('message', 'C0GENERAL:1765411260.000200')).toMatchObject({
      text: 'Thanks!',
      shared: { thread: { id: `C0GENERAL:${THREAD_ROOT}` } },
    })
    expect(await fetch('thread', `C0GENERAL:${THREAD_ROOT}`)).toMatchObject({
      type: 'thread',
      data: { reply_count: 2 },
    })
    // Gone, or not a thread root any more.
    expect(await fetch('message', 'C0GENERAL:1.000000')).toBeUndefined()
    expect(await fetch('message', 'C0NOPE:1765411800.000400')).toBeUndefined()
    expect(await fetch('thread', 'C0GENERAL:1765411800.000400')).toBeUndefined()
    expect(await fetch('message', 'bad-id')).toBeUndefined()
  })
})

describe('channels and users', () => {
  it('reads each channel kind, page by page', async () => {
    const h = await make()
    const run = await h.sync('channels')
    expect(run.pages).toHaveLength(2)
    expect(ids(run.records, 'channel')).toEqual(['C0DEV', 'C0GENERAL', 'C0RANDOM', 'D0ADA'])
    expect(JSON.parse(run.cursors[0]!)).toEqual({ v: 1, c: 'page:2' })
    // Slack has no "changed since" filter: the next poll reads the list from the start.
    expect(run.pages.at(-1)).toMatchObject({ done: true, nextPoll: '{"v":1}' })
    const again = await h.sync('channels', { cursor: run.pages.at(-1)?.nextPoll })
    expect(ids(again.records, 'channel')).toHaveLength(4)
  })

  it('reads the users and resumes from the second page', async () => {
    const h = await make()
    const run = await h.sync('users')
    expect(ids(run.records, 'user')).toEqual(['U0ADA', 'U0BOT', 'U0GRACE'])
    const resumed = await h.sync('users', { cursor: run.cursors[0] })
    expect(ids(resumed.records, 'user')).toEqual(['U0BOT'])
    const people = await h.biscuit.query({ type: 'person', shared: true }, h.caller)
    expect(people.records.map(record => record.title).sort()).toEqual([
      'Ada Lovelace',
      'Biscuit',
      'Grace Hopper',
    ])
  })

  it('fetches one record, and gives nothing for a record that is gone', async () => {
    const h = await make()
    const [channelResource, userResource] = [
      connector.sync!.find(item => item.name === 'channels')!,
      connector.sync!.find(item => item.name === 'users')!,
    ]
    const ref = (type: string, id: string) => ({ connector: 'slack', type, id })
    expect(await channelResource.fetch!(h.context(), ref('channel', 'C0DEV'))).toMatchObject({
      title: '#dev-private',
    })
    expect(await channelResource.fetch!(h.context(), ref('channel', 'C0GONE'))).toBeUndefined()
    expect(await userResource.fetch!(h.context(), ref('user', 'U0GRACE'))).toMatchObject({
      title: 'Grace Hopper',
    })
    expect(await userResource.fetch!(h.context(), ref('user', 'U0GONE'))).toBeUndefined()
  })

  it('reads the channel types from the settings', async () => {
    const h = await make({ channelTypes: 'public_channel' })
    await h.sync('channels')
    expect(bodies(h, '/api/conversations.list')[0]?.['types']).toBe('public_channel')
  })
})

import { recordProblems } from '@biscuit-ts/test-support'
import { describe, expect, it } from 'vitest'
import {
  channelRecord,
  messageChanges,
  messageRecord,
  parseMessageId,
  permalink,
  slack,
  threadRecord,
  tsToIso,
  userRecord,
  workspaceOf,
} from '../src/index.js'
import { channels, history, replies, TEAM, THREAD_ROOT, users, WORKSPACE_URL } from './helpers.js'

const workspace = { workspaceUrl: WORKSPACE_URL, teamId: TEAM }
const root = history['C0GENERAL']![2]!
const reply = replies[`C0GENERAL:${THREAD_ROOT}`]![2]!

describe('messages', () => {
  it('maps a message to the shared message, with the channel as the scope', () => {
    const record = messageRecord(history['C0GENERAL']![1]!, 'C0GENERAL', workspace)
    expect(record).toMatchObject({
      connector: 'slack',
      type: 'message',
      id: 'C0GENERAL:1765411800.000400',
      scope: 'C0GENERAL',
      url: 'https://acme.slack.com/archives/C0GENERAL/p1765411800000400',
      text: 'Standup notes are in the doc.',
      title: 'Standup notes are in the doc.',
      updatedAt: '2025-12-11T00:10:00.000Z',
      shared: {
        type: 'message',
        body: 'Standup notes are in the doc.',
        author: { connector: 'slack', type: 'user', id: 'U0ADA' },
        sentAt: '2025-12-11T00:10:00.000Z',
      },
    })
    // Reactions are data on the message.
    expect(record?.data).toMatchObject({
      channel: 'C0GENERAL',
      reactions: [{ name: 'eyes', users: ['U0GRACE'], count: 1 }],
    })
    expect(record?.shared).not.toHaveProperty('thread')
    expect(recordProblems(record!, slack)).toEqual([])
  })

  it('points a reply at its thread and links it with thread_ts', () => {
    const record = messageRecord(reply, 'C0GENERAL', workspace)
    expect(record?.shared).toMatchObject({
      thread: { connector: 'slack', type: 'thread', id: `C0GENERAL:${THREAD_ROOT}` },
    })
    expect(record?.url).toBe(
      `https://acme.slack.com/archives/C0GENERAL/p1765411320000300?thread_ts=${THREAD_ROOT}&cid=C0GENERAL`,
    )
    // The time of the edit is the time of the last change.
    expect(record?.updatedAt).toBe(tsToIso('1765411400.000000'))
    expect(threadRecord(reply, 'C0GENERAL', workspace)).toBeUndefined()
  })

  it('maps a thread root to a message and a thread', () => {
    const changes = messageChanges(root, 'C0GENERAL', workspace)
    expect(
      changes.map(change => (change.op === 'upsert' ? change.record.type : change.op)),
    ).toEqual(['message', 'thread'])
    const thread = threadRecord(root, 'C0GENERAL', workspace)
    expect(thread).toMatchObject({
      type: 'thread',
      id: `C0GENERAL:${THREAD_ROOT}`,
      scope: 'C0GENERAL',
      title: 'The deploy is done.',
      updatedAt: tsToIso('1765411320.000300'),
      url: 'https://acme.slack.com/archives/C0GENERAL/p1765411200000100',
      data: { channel: 'C0GENERAL', reply_count: 2, reply_users: ['U0GRACE'] },
      shared: {
        type: 'thread',
        title: 'The deploy is done.',
        container: 'C0GENERAL',
        author: { connector: 'slack', type: 'user', id: 'U0ADA' },
        startedAt: tsToIso(THREAD_ROOT),
      },
    })
    expect(recordProblems(thread!, slack)).toEqual([])
    const message = messageRecord(root, 'C0GENERAL', workspace)
    expect(message?.shared).toMatchObject({ thread: { type: 'thread', id: thread?.id } })
  })

  it('gives no URL when the workspace URL is not known, and no record with no ts', () => {
    expect(messageRecord(root, 'C0GENERAL')?.url).toBeUndefined()
    expect(messageRecord({ text: 'x' }, 'C0GENERAL')).toBeUndefined()
    expect(messageChanges({ text: 'x' }, 'C0GENERAL')).toEqual([])
  })

  it('reads and writes message ids and permalinks', () => {
    expect(parseMessageId('C1:17.000100')).toEqual({ channel: 'C1', ts: '17.000100' })
    expect(parseMessageId('nope')).toBeUndefined()
    expect(permalink('https://a.slack.com', 'C1', '1765411200.000100')).toBe(
      'https://a.slack.com/archives/C1/p1765411200000100',
    )
    expect(tsToIso('')).toBeUndefined()
    expect(tsToIso('abc')).toBeUndefined()
  })
})

describe('users', () => {
  it('maps a user to a person', () => {
    const record = userRecord(users[0]!, workspace)
    expect(record).toMatchObject({
      type: 'user',
      id: 'U0ADA',
      title: 'Ada Lovelace',
      scope: TEAM,
      url: 'https://acme.slack.com/team/U0ADA',
      updatedAt: '2025-12-06T05:46:40.000Z',
      shared: {
        type: 'person',
        name: 'Ada Lovelace',
        handle: 'ada',
        email: 'ada@acme.test',
        avatarUrl: 'https://avatars.example.test/ada-192.png',
        bot: false,
      },
    })
    expect(recordProblems(record!, slack)).toEqual([])
  })

  it('has no email without the scope users:read.email, and marks a bot', () => {
    const grace = userRecord(users[1]!, workspace)
    expect(grace?.shared).not.toHaveProperty('email')
    expect(grace?.shared).toMatchObject({ name: 'Grace Hopper', handle: 'grace' })
    expect(userRecord(users[2]!, workspace)?.shared).toMatchObject({ bot: true })
    expect(userRecord({}, workspace)).toBeUndefined()
  })
})

describe('channels', () => {
  it('maps a channel with no shared type: it is the scope', () => {
    const record = channelRecord(channels[0]!, workspace)
    expect(record).toMatchObject({
      type: 'channel',
      id: 'C0GENERAL',
      scope: 'C0GENERAL',
      title: '#general',
      url: 'https://acme.slack.com/archives/C0GENERAL',
      updatedAt: '2025-12-06T05:46:40.000Z',
    })
    expect(record?.text).toContain('Company news')
    expect(record).not.toHaveProperty('shared')
    expect(recordProblems(record!, slack)).toEqual([])
  })

  it('names a DM and keeps a private channel in its own scope', () => {
    expect(channelRecord(channels[3]!, workspace)).toMatchObject({
      title: 'DM with U0ADA',
      scope: 'D0ADA',
      updatedAt: '2023-11-14T22:13:23.000Z',
    })
    expect(channelRecord(channels[2]!, workspace)).toMatchObject({
      scope: 'C0DEV',
      data: { is_private: true },
    })
  })
})

it('reads the workspace from the connection', () => {
  expect(workspaceOf({ account: 'T1', meta: { workspaceUrl: 'https://a.slack.com/' } })).toEqual({
    workspaceUrl: 'https://a.slack.com/',
    teamId: 'T1',
  })
  expect(workspaceOf({ account: 'E1', meta: { teamId: 'T9' } })).toEqual({ teamId: 'T9' })
})

it('declares the native types and their shared types', () => {
  expect(slack.types.map(type => [type.name, type.shared])).toEqual([
    ['channel', undefined],
    ['message', 'message'],
    ['thread', 'thread'],
    ['user', 'person'],
  ])
})

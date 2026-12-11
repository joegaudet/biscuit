// The fake Slack workspace of the tests.
//
// Where the data comes from (rule 6): each API answer below is HAND-MADE. Its shape follows the
// response types of the official Node SDK (@slack/web-api 8.7.0, types/response/*.ts:
// ConversationsListResponse, ConversationsHistoryResponse, ConversationsRepliesResponse,
// UsersListResponse, AuthTestResponse, OauthV2AccessResponse). No answer was recorded from
// Slack. The webhook fixtures in tests/fixtures/events come from the java-slack-sdk samples.
import { readFileSync } from 'node:fs'
import type { FakeRequest, FakeService } from '@biscuit-ts/test-support'
import {
  FAKE_ACCESS_TOKEN,
  FAKE_REFRESH_TOKEN,
  FAKE_REFRESHED_TOKEN,
} from '@biscuit-ts/test-support'

type Row = Record<string, unknown>

export const TEAM = 'T0ACME'
export const WORKSPACE_URL = 'https://acme.slack.com/'
export const SIGNING_SECRET = 'fake-signing-secret'
/** The clock of the tests. The fake messages are up to one hour older. */
export const NOW = new Date(1765411200 * 1000 + 3_600_000)

export const connectionMeta = { teamId: TEAM, workspaceUrl: WORKSPACE_URL, botUserId: 'U0BOT' }

export const authTest = {
  ok: true,
  url: WORKSPACE_URL,
  team: 'Acme',
  user: 'biscuit',
  team_id: TEAM,
  user_id: 'U0BOT',
  bot_id: 'B0BOT',
  is_enterprise_install: false,
}

/** The extra fields of an `oauth.v2.access` answer, on top of the standard OAuth fields. */
export const oauthToken = {
  ok: true,
  app_id: 'A0BISCUIT',
  bot_user_id: 'U0BOT',
  scope: 'channels:read,channels:history,chat:write',
  token_type: 'bot',
  team: { id: TEAM, name: 'Acme' },
  is_enterprise_install: false,
  authed_user: {
    id: 'U0ADA',
    scope: 'search:read,channels:history',
    access_token: FAKE_ACCESS_TOKEN,
    token_type: 'user',
  },
}

export const channels: Row[] = [
  {
    id: 'C0GENERAL',
    name: 'general',
    is_channel: true,
    is_private: false,
    is_member: true,
    is_archived: false,
    created: 1700000000,
    updated: 1765000000000,
    topic: { value: 'Company news', creator: 'U0ADA', last_set: 1700000000 },
    purpose: { value: 'Everything that each person must know', creator: 'U0ADA', last_set: 0 },
    num_members: 3,
  },
  {
    id: 'C0RANDOM',
    name: 'random',
    is_channel: true,
    is_private: false,
    is_member: false,
    is_archived: false,
    created: 1700000001,
  },
  {
    id: 'C0DEV',
    name: 'dev-private',
    is_channel: true,
    is_group: true,
    is_private: true,
    is_member: true,
    is_archived: false,
    created: 1700000002,
  },
  { id: 'D0ADA', is_im: true, user: 'U0ADA', created: 1700000003 },
]

export const users: Row[] = [
  {
    id: 'U0ADA',
    team_id: TEAM,
    name: 'ada',
    real_name: 'Ada Lovelace',
    deleted: false,
    is_bot: false,
    updated: 1765000000,
    profile: {
      display_name: 'ada',
      real_name: 'Ada Lovelace',
      title: 'Engineer',
      email: 'ada@acme.test',
      image_72: 'https://avatars.example.test/ada-72.png',
      image_192: 'https://avatars.example.test/ada-192.png',
    },
  },
  {
    id: 'U0GRACE',
    team_id: TEAM,
    name: 'grace',
    real_name: 'Grace Hopper',
    deleted: false,
    is_bot: false,
    updated: 1765000001,
    // No email: the token has no `users:read.email` scope for this user.
    profile: { display_name: '', real_name: 'Grace Hopper' },
  },
  {
    id: 'U0BOT',
    team_id: TEAM,
    name: 'biscuit',
    real_name: 'Biscuit',
    deleted: false,
    is_bot: true,
    updated: 1765000002,
    profile: { display_name: 'biscuit', bot_id: 'B0BOT' },
  },
]

const ROOT = '1765411200.000100'
export const THREAD_ROOT = ROOT

/** Newest first, as `conversations.history` answers. Replies are not in the history. */
export const history: Record<string, Row[]> = {
  C0GENERAL: [
    { type: 'message', user: 'U0GRACE', text: 'Lunch?', ts: '1765411900.000500' },
    {
      type: 'message',
      user: 'U0ADA',
      text: 'Standup notes are in the doc.',
      ts: '1765411800.000400',
      reactions: [{ name: 'eyes', users: ['U0GRACE'], count: 1 }],
    },
    {
      type: 'message',
      user: 'U0ADA',
      text: 'The deploy is done.\nSee <https://github.com/acme/app/pull/42>',
      ts: ROOT,
      thread_ts: ROOT,
      reply_count: 2,
      reply_users_count: 1,
      latest_reply: '1765411320.000300',
      reply_users: ['U0GRACE'],
    },
  ],
  C0DEV: [{ type: 'message', user: 'U0ADA', text: 'Secret plan', ts: '1765411000.000100' }],
  D0ADA: [{ type: 'message', user: 'U0ADA', text: 'Hi bot', ts: '1765410000.000100' }],
}

/** Oldest first, as `conversations.replies` answers. The root is the first item. */
export const replies: Record<string, Row[]> = {
  [`C0GENERAL:${ROOT}`]: [
    history['C0GENERAL']![2]!,
    {
      type: 'message',
      user: 'U0GRACE',
      text: 'Thanks!',
      ts: '1765411260.000200',
      thread_ts: ROOT,
      parent_user_id: 'U0ADA',
    },
    {
      type: 'message',
      user: 'U0GRACE',
      text: 'It works.',
      ts: '1765411320.000300',
      thread_ts: ROOT,
      parent_user_id: 'U0ADA',
      edited: { user: 'U0GRACE', ts: '1765411400.000000' },
    },
  ],
}

function form(request: FakeRequest): Record<string, string> {
  return (request.body ?? {}) as Record<string, string>
}

/** One page of a list, with the Slack cursor shape. The cursor is the offset as text. */
function page(key: string, items: readonly Row[], cursor: string | undefined, size: number): Row {
  const start = cursor ? Number(cursor.replace('page:', '')) : 0
  const end = start + size
  return {
    ok: true,
    [key]: items.slice(start, end),
    has_more: end < items.length,
    response_metadata: { next_cursor: end < items.length ? `page:${end}` : '' },
  }
}

const error = (code: string): Row => ({ ok: false, error: code })

/** The routes of the fake workspace. Each list has pages of two items. */
export function slackRoutes(service: FakeService): void {
  const prefix = '/api'
  service
    // The token URL of Slack is below the base URL of the API, so it is a route of this service.
    .on('POST', `${prefix}/oauth.v2.access`, request => {
      const refresh = form(request)['grant_type'] === 'refresh_token'
      return {
        ...oauthToken,
        access_token: refresh ? FAKE_REFRESHED_TOKEN : FAKE_ACCESS_TOKEN,
        refresh_token: FAKE_REFRESH_TOKEN,
        expires_in: 43200,
      }
    })
    .on('POST', `${prefix}/auth.test`, authTest)
    .on('POST', `${prefix}/conversations.list`, request =>
      page('channels', channels, form(request)['cursor'], 2),
    )
    .on('POST', `${prefix}/conversations.info`, request => {
      const channel = channels.find(item => item['id'] === form(request)['channel'])
      return channel ? { ok: true, channel } : error('channel_not_found')
    })
    .on('POST', `${prefix}/users.list`, request =>
      page('members', users, form(request)['cursor'], 2),
    )
    .on('POST', `${prefix}/users.info`, request => {
      const user = users.find(item => item['id'] === form(request)['user'])
      return user ? { ok: true, user } : error('user_not_found')
    })
    .on('POST', `${prefix}/conversations.history`, request => {
      const input = form(request)
      const all = history[input['channel'] ?? '']
      if (!all)
        return error(input['channel'] === 'C0RANDOM' ? 'not_in_channel' : 'channel_not_found')
      const oldest = Number(input['oldest'] ?? 0)
      const latest = Number(input['latest'] ?? Number.POSITIVE_INFINITY)
      const inclusive = input['inclusive'] === 'true'
      const items = all.filter(item => {
        const ts = Number(item['ts'])
        return inclusive ? ts >= oldest && ts <= latest : ts > oldest && ts < latest
      })
      return page('messages', items, input['cursor'], 2)
    })
    .on('POST', `${prefix}/conversations.replies`, request => {
      const input = form(request)
      const all = replies[`${input['channel']}:${input['ts']}`]
      if (all) return page('messages', all, input['cursor'], 2)
      // The `ts` of a reply gives that one message.
      const reply = Object.entries(replies)
        .filter(([key]) => key.startsWith(`${input['channel']}:`))
        .flatMap(([, items]) => items)
        .find(item => item['ts'] === input['ts'])
      return reply ? { ok: true, messages: [reply], has_more: false } : error('thread_not_found')
    })
}

export interface EventFixture {
  readonly name: string
  readonly body: Record<string, unknown> & { event: Record<string, unknown> }
  readonly source: { kind: string; from?: string }
}

export function eventFixture(name: string): EventFixture {
  const path = new URL(`./fixtures/events/${name}.json`, import.meta.url)
  const file = JSON.parse(readFileSync(path, 'utf8')) as Omit<EventFixture, 'name'>
  return { name, ...file }
}

export const EVENT_NAMES = [
  'message',
  'message-thread-reply',
  'message-changed',
  'message-deleted',
  'reaction-added',
  'reaction-removed',
  'channel-created',
  'channel-rename',
  'channel-archive',
  'channel-unarchive',
  'member-joined-channel',
  'user-change',
  'team-join',
] as const

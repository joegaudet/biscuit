// Builds the webhook fixtures in tests/fixtures/events from the event samples of the
// official Java SDK (slackapi/java-slack-sdk, json-logs/samples/events, MIT).
//
//   node scripts/fixtures.ts
//
// A vendor sample has the real shape of an event, but each value is a placeholder ("" or 123).
// This script keeps the shape, drops the Block Kit lists, removes the empty placeholders and
// puts hand-made values in the keys that the tests read. Each fixture says so in `source`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const samples = resolve(
  process.env['BISCUIT_SCHEMAS'] ?? '/home/user/biscuit-schemas',
  'slack/java-slack-sdk-event-samples',
)
const out = join(packageDir, 'tests/fixtures/events')

type Value = unknown
const DROP = new Set(['blocks', 'attachments', 'files', 'bot_profile', 'room', 'root'])

/** Removes the placeholders of a sample: empty strings, lists of them, and the big lists. */
function prune(value: Value): Value {
  if (Array.isArray(value)) {
    const items = value.map(prune).filter(item => item !== undefined)
    return items.length > 0 ? items : undefined
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([key]) => !DROP.has(key))
      .map(([key, item]) => [key, prune(item)] as const)
      .filter(([, item]) => item !== undefined)
    return entries.length > 0 ? Object.fromEntries(entries) : undefined
  }
  return value === '' || value === '0000000000.000000' ? undefined : value
}

function merge(base: Value, patch: Value): Value {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const target: Record<string, Value> =
    base !== null && typeof base === 'object' && !Array.isArray(base)
      ? { ...(base as Record<string, Value>) }
      : {}
  for (const [key, item] of Object.entries(patch)) target[key] = merge(target[key], item)
  return target
}

const TEAM = 'T0ACME'
const envelope = (id: string): Record<string, Value> => ({
  team_id: TEAM,
  api_app_id: 'A0BISCUIT',
  type: 'event_callback',
  event_id: id,
  event_time: 1765411200,
  authorizations: [{ team_id: TEAM, user_id: 'U0BOT', is_bot: true, is_enterprise_install: false }],
})
const user = (id: string, name: string, email: string): Record<string, Value> => ({
  id,
  team_id: TEAM,
  name,
  real_name: name === 'ada' ? 'Ada Lovelace' : 'Grace Hopper',
  updated: 1765411200,
  profile: { display_name: name, email, image_192: `https://avatars.example.test/${id}.png` },
})

const FIXTURES: readonly { name: string; sample: string; patch: Record<string, Value> }[] = [
  {
    name: 'message',
    sample: 'MessagePayload',
    patch: {
      ...envelope('Ev0MESSAGE'),
      event: {
        channel: 'C0GENERAL',
        user: 'U0ADA',
        team: TEAM,
        text: 'The deploy is done. See https://acme.slack.com/archives/C0DEV/p1765400000000100',
        ts: '1765411200.000100',
        event_ts: '1765411200.000100',
        channel_type: 'channel',
      },
    },
  },
  {
    name: 'message-thread-reply',
    sample: 'MessagePayload',
    patch: {
      ...envelope('Ev0REPLY'),
      event: {
        channel: 'C0GENERAL',
        user: 'U0GRACE',
        team: TEAM,
        text: 'Thanks!',
        ts: '1765411260.000200',
        thread_ts: '1765411200.000100',
        parent_user_id: 'U0ADA',
        event_ts: '1765411260.000200',
        channel_type: 'channel',
      },
    },
  },
  {
    name: 'message-changed',
    sample: 'MessageChangedPayload',
    patch: {
      ...envelope('Ev0CHANGED'),
      event: {
        channel: 'C0GENERAL',
        ts: '1765411300.000300',
        event_ts: '1765411300.000300',
        channel_type: 'channel',
        message: {
          user: 'U0ADA',
          team: TEAM,
          text: 'The deploy is done and checked.',
          ts: '1765411200.000100',
          thread_ts: '1765411200.000100',
          reply_count: 1,
          reply_users_count: 1,
          latest_reply: '1765411260.000200',
          edited: { user: 'U0ADA', ts: '1765411300.000000' },
        },
        previous_message: {
          user: 'U0ADA',
          text: 'The deploy is done.',
          ts: '1765411200.000100',
          reply_count: 1,
          reply_users_count: 1,
        },
      },
    },
  },
  {
    name: 'message-deleted',
    sample: 'MessageDeletedPayload',
    patch: {
      ...envelope('Ev0DELETED'),
      event: {
        channel: 'C0GENERAL',
        deleted_ts: '1765411260.000200',
        ts: '1765411400.000400',
        event_ts: '1765411400.000400',
        previous_message: {
          user: 'U0GRACE',
          text: 'Thanks!',
          ts: '1765411260.000200',
          thread_ts: '1765411200.000100',
        },
      },
    },
  },
  {
    name: 'reaction-added',
    sample: 'ReactionAddedPayload',
    patch: {
      ...envelope('Ev0REACTION1'),
      event: {
        user: 'U0GRACE',
        reaction: 'tada',
        item_user: 'U0ADA',
        item: { type: 'message', channel: 'C0GENERAL', ts: '1765411200.000100' },
        event_ts: '1765411500.000500',
      },
    },
  },
  {
    name: 'reaction-removed',
    sample: 'ReactionRemovedPayload',
    patch: {
      ...envelope('Ev0REACTION2'),
      event: {
        user: 'U0GRACE',
        reaction: 'tada',
        item_user: 'U0ADA',
        item: { type: 'message', channel: 'C0GENERAL', ts: '1765411200.000100' },
        event_ts: '1765411600.000600',
      },
    },
  },
  {
    name: 'channel-created',
    sample: 'ChannelCreatedPayload',
    patch: {
      ...envelope('Ev0CHANNEL1'),
      event: {
        channel: {
          id: 'C0NEW',
          name: 'launch',
          name_normalized: 'launch',
          is_channel: true,
          created: 1765411200,
          creator: 'U0ADA',
          updated: 1765411200000,
          unlinked: 0,
          is_moved: 0,
        },
        event_ts: '1765411200.000700',
      },
    },
  },
  {
    name: 'channel-rename',
    sample: 'ChannelRenamePayload',
    patch: {
      ...envelope('Ev0CHANNEL2'),
      event: {
        channel: {
          id: 'C0GENERAL',
          name: 'announcements',
          name_normalized: 'announcements',
          is_channel: true,
          created: 1700000000,
        },
        event_ts: '1765411200.000800',
      },
    },
  },
  {
    name: 'channel-archive',
    sample: 'ChannelArchivePayload',
    patch: {
      ...envelope('Ev0CHANNEL3'),
      event: { channel: 'C0GENERAL', user: 'U0ADA', is_moved: 0, event_ts: '1765411200.000900' },
    },
  },
  {
    name: 'channel-unarchive',
    sample: 'ChannelUnarchivePayload',
    patch: {
      ...envelope('Ev0CHANNEL4'),
      event: { channel: 'C0GENERAL', user: 'U0ADA', event_ts: '1765411200.001000' },
    },
  },
  {
    name: 'member-joined-channel',
    sample: 'MemberJoinedChannelPayload',
    patch: {
      ...envelope('Ev0MEMBER'),
      event: {
        user: 'U0GRACE',
        channel: 'C0GENERAL',
        channel_type: 'C',
        team: TEAM,
        inviter: 'U0ADA',
        event_ts: '1765411200.001100',
      },
    },
  },
  {
    name: 'user-change',
    sample: 'UserChangePayload',
    patch: {
      ...envelope('Ev0USER1'),
      event: { user: user('U0ADA', 'ada', 'ada@acme.test'), cache_ts: 1765411200 },
    },
  },
  {
    name: 'team-join',
    sample: 'TeamJoinPayload',
    patch: {
      ...envelope('Ev0USER2'),
      event: { user: user('U0GRACE', 'grace', 'grace@acme.test') },
    },
  },
]

mkdirSync(out, { recursive: true })
for (const item of FIXTURES) {
  const sample: unknown = JSON.parse(readFileSync(join(samples, `${item.sample}.json`), 'utf8'))
  const body = merge(prune(sample), item.patch)
  const path = join(out, `${item.name}.json`)
  const options = (await prettier.resolveConfig(path)) ?? {}
  const text = await prettier.format(
    JSON.stringify({
      source: {
        kind: 'vendor-sdk',
        from:
          `slackapi/java-slack-sdk json-logs/samples/events/${item.sample}.json: the shape is ` +
          'the vendor sample. The values are hand-made by scripts/fixtures.ts, and the Block Kit ' +
          'lists and the empty placeholders are removed.',
      },
      body,
    }),
    { ...options, parser: 'json' },
  )
  writeFileSync(path, text)
}
console.log(`${FIXTURES.length} fixtures written to ${out}`)

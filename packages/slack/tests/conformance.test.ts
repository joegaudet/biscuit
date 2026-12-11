import { readFileSync } from 'node:fs'
import { connectorConformance } from '@biscuit-ts/test-support/conformance'
import { slack, slackAdmin } from '../src/index.js'
import {
  connectionMeta,
  EVENT_NAMES,
  eventFixture,
  oauthToken,
  SIGNING_SECRET,
  slackRoutes,
  TEAM,
  THREAD_ROOT,
} from './helpers.js'

interface Row {
  method: string
  access: 'read' | 'write'
  status: 'action' | 'skipped'
}
const table = JSON.parse(
  readFileSync(new URL('../data/methods.json', import.meta.url), 'utf8'),
) as { methods: Row[] }

// The parity target: each of the 324 methods of the official Node SDK.
const schemaOperations = table.methods.map(row => `POST /${row.method}`)
// Each Slack method is a POST, also a read. The reviewed table says which methods read.
const readExceptions = table.methods
  .filter(row => row.access === 'read')
  .map(row => `slack.${row.method}`)

const options = {
  routes: slackRoutes,
  secrets: { signingSecret: SIGNING_SECRET },
  // The fake messages have fixed times. A long window keeps them in the backfill.
  settings: { backfillDays: 36_500 },
  connection: { account: TEAM, meta: connectionMeta },
  oauth: { token: oauthToken },
  readExceptions,
  schemaOperations,
  actionSamples: {
    'slack.auth.test': {},
    'slack.conversations.list': { types: 'public_channel', limit: 2 },
    'slack.conversations.history': { channel: 'C0GENERAL' },
    'slack.users.info': { user: 'U0ADA' },
  },
  webhook: { scheme: 'slack' as const, secret: SIGNING_SECRET },
  webhookFixtures: EVENT_NAMES.map(name => eventFixture(name)),
  sync: {
    channels: { refetch: { connector: 'slack', type: 'channel', id: 'C0GENERAL' } },
    users: { refetch: { connector: 'slack', type: 'user', id: 'U0ADA' } },
    messages: {
      refetch: { connector: 'slack', type: 'message', id: `C0GENERAL:${THREAD_ROOT}` },
    },
  },
  referenceSamples: [
    {
      text: 'See https://acme.slack.com/archives/C0GENERAL/p1765411200000100 for the news',
      ref: { connector: 'slack', type: 'message', id: 'C0GENERAL:1765411200.000100' },
    },
    {
      text: 'Join https://acme.slack.com/archives/C0GENERAL.',
      ref: { connector: 'slack', type: 'channel', id: 'C0GENERAL' },
    },
    { text: 'https://example.com/archives/C0GENERAL/p1765411200000100', ref: null },
  ],
}

connectorConformance(slack, options)
connectorConformance(slackAdmin, options)

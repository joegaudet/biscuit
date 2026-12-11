import { readFileSync } from 'node:fs'
import { readOpenApi } from '@biscuit-ts/codegen'
import {
  FAKE_ACCESS_TOKEN,
  FAKE_REFRESH_TOKEN,
  FAKE_REFRESHED_TOKEN,
} from '@biscuit-ts/test-support'
import {
  connectorConformance,
  type CheckId,
  type ConformanceOptions,
} from '@biscuit-ts/test-support/conformance'
import { createSync, notion, WEBHOOK_EVENTS, WEBHOOK_SECRET } from '../src/index.js'
import {
  BOT_ID,
  COMMENT_ID,
  connection,
  DATABASE_ID,
  DATA_SOURCE_ID,
  DISCUSSION_ID,
  DOC_ID,
  event,
  notionRoutes,
  TASK_ID,
  world,
  WORKSPACE_ID,
} from './fixtures.js'

const TOKEN = 'fake-notion-verification-token-3b1d'
const document: unknown = JSON.parse(
  readFileSync(new URL('../schema/.generated/notion-sdk.openapi.json', import.meta.url), 'utf8'),
)
const schemaOperations = readOpenApi(document, { connector: 'notion' }).map(
  operation => operation.operation!,
)

// The fixtures have fixed dates, so the clock of the backfill limit is fixed too.
const connector = {
  ...notion,
  sync: createSync({ now: () => new Date('2026-12-11T00:00:00.000Z') }),
}

// The workspace fields of `OauthTokenResponse` (api-endpoints/oauth.ts), hand-made.
const workspaceToken = {
  bot_id: BOT_ID,
  workspace_id: WORKSPACE_ID,
  workspace_name: 'Acme',
  workspace_icon: null,
  owner: { type: 'workspace', workspace: true },
  duplicated_template_id: null,
}

const entities: Record<string, { id: string; type: string }> = {
  page: { id: TASK_ID, type: 'page' },
  database: { id: DATABASE_ID, type: 'database' },
  data_source: { id: DATA_SOURCE_ID, type: 'data_source' },
  comment: { id: COMMENT_ID, type: 'comment' },
  file_upload: { id: 'a3f9d3e2-1abc-42de-b904-badc0ffee000', type: 'file_upload' },
  view: { id: 'a3f9d3e2-1abc-42de-b904-badc0ffee001', type: 'view' },
}

// The token URL of Notion is below the base URL of the connector (`…/v1/oauth/token`). The suite
// adds a route for that absolute URL, and reads its requests by that URL. The fake service
// matches an absolute URL of its own origin against the path below its base URL, so with the
// base URL `…/v1` that route never matches. Two runs cover each check:
// 1. The base URL of the connector, with a token route of this file. It skips `auth.oauth`,
//    which counts the token requests by the absolute URL.
// 2. A fake service with the origin as its base URL, for `auth.oauth` only.

/** The token answer of the suite (`tokenResponse` in its checks), plus the workspace fields. */
const tokenAnswer = (request: { body: unknown }): object => ({
  access_token:
    (request.body as { grant_type?: string } | undefined)?.grant_type === 'refresh_token'
      ? FAKE_REFRESHED_TOKEN
      : FAKE_ACCESS_TOKEN,
  refresh_token: FAKE_REFRESH_TOKEN,
  token_type: 'bearer',
  expires_in: 3600,
  ...workspaceToken,
})

const options: ConformanceOptions = {
  routes: service => {
    notionRoutes(service, world())
    service.on('POST', '/oauth/token', tokenAnswer)
  },
  secrets: { [WEBHOOK_SECRET]: TOKEN },
  // One search result for each request, so that each search resource has two pages or more.
  settings: { syncPageSize: 1, backfillDays: 0 },
  connection,
  // POST endpoints that only read: `POST /search` and each `POST .../query`.
  readExceptions: connector.actions
    .filter(action => action.risk === 'read' && (action as { method?: string }).method === 'POST')
    .map(action => action.name),
  schemaOperations,
  oauth: { token: workspaceToken },
  actionSamples: {
    'notion.users.getSelf': {},
    'notion.pages.get': { page_id: TASK_ID },
    'notion.blocks.listChildren': { block_id: TASK_ID },
    'notion.comments.list': { block_id: TASK_ID },
    'notion.search.search': { query: 'plan' },
  },
  webhook: { scheme: 'notion', secret: TOKEN },
  // One hand-made event for each of the 32 types of api-endpoints/webhooks.ts.
  webhookFixtures: Object.keys(WEBHOOK_EVENTS).map(type => ({
    name: type,
    body: event(
      type,
      entities[type.split('.')[0]!]!,
      type.startsWith('comment.')
        ? { parent: { id: TASK_ID, type: 'page' }, page_id: TASK_ID, discussion_id: DISCUSSION_ID }
        : { parent: { id: DATABASE_ID, type: 'database' } },
    ),
  })),
  sync: {
    // The fake workspace has one data source and two users: one page each.
    data_sources: { singlePage: true },
    users: { singlePage: true },
  },
  searchableTypes: ['page', 'task', 'comment'],
  referenceSamples: [
    {
      text: `See https://www.notion.so/acme/Launch-plan-${DOC_ID.replaceAll('-', '')} for the plan`,
      ref: { connector: 'notion', type: 'page', id: DOC_ID },
    },
    {
      text: `https://notion.so/${TASK_ID}`,
      ref: { connector: 'notion', type: 'page', id: TASK_ID },
    },
    { text: 'https://www.notion.so/help/guides', ref: null },
  ],
}

connectorConformance(connector, { ...options, skip: ['auth.oauth'] })

const ALL_CHECKS: readonly CheckId[] = [
  'define',
  'actions.names',
  'actions.meta',
  'actions.input',
  'actions.risk',
  'parity',
  'auth.specs',
  'auth.oauth',
  'auth.token',
  'http.origin',
  'http.refresh',
  'http.leak',
  'webhooks.signature',
  'webhooks.delivery',
  'webhooks.changes',
  'sync.pull',
  'sync.resume',
  'sync.fetch',
  'references.pattern',
  'references.samples',
]

connectorConformance(connector, {
  ...options,
  service: { baseUrl: 'https://api.notion.com' },
  routes: service => notionRoutes(service, world(), '/v1'),
  skip: ALL_CHECKS.filter(check => check !== 'auth.oauth'),
})

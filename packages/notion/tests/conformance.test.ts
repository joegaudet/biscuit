import { readFileSync } from 'node:fs'
import { readOpenApi } from '@biscuit-ts/codegen'
import { connectorConformance, type ConformanceOptions } from '@biscuit-ts/test-support/conformance'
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

const options: ConformanceOptions = {
  // The token URL is below the base URL (`…/v1/oauth/token`). The suite adds its own route for
  // that absolute URL, and `oauth.token` below adds the workspace fields to its answer.
  routes: service => notionRoutes(service, world()),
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

// One run, with no skipped check.
connectorConformance(connector, options)

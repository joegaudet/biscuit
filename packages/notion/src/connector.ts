import { defineConnector, type Connector } from '@biscuit-ts/core'
import { actions } from './actions.js'
import { auth } from './auth.js'
import { BASE_URL, DEFAULT_NOTION_VERSION, NOTION } from './constants.js'
import { skipped } from './overrides.js'
import { rateLimit } from './rate-limit.js'
import { types } from './records.js'
import { references } from './references.js'
import { sync } from './sync.js'
import { webhooks } from './webhooks.js'

/** The Notion connector. */
export const notion: Connector = defineConnector({
  id: NOTION,
  name: 'Notion',
  description:
    'Pages, databases, data sources, blocks, comments and users of a Notion workspace, through ' +
    'the pages that are shared with the integration.',
  baseUrl: BASE_URL,
  auth,
  // The default `authorize` sends `Authorization: Bearer <token>`, as the SDK does.
  headers: { 'Notion-Version': DEFAULT_NOTION_VERSION },
  actions,
  types,
  webhooks,
  sync,
  references,
  rateLimit: response => rateLimit(response),
  skipped,
})
